"""Offline coverage for the pre-merge benchmark comparison."""
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from benchmarks import compare

LIMITS = dict(accuracy=0.5, group=1, speed=10, tokens=5)


def trial(**changes):
    return dict(items=1000, group_correct=[400, 400], correct=800, seconds=10,
                input_tokens=40000, output_tokens=10000, error=None, limit=30,
                meteringComplete=True) | changes


def pairs(*candidates):
    return [dict(trial() if role == "baseline" else candidates[n - 1], pair=n, role=role)
            for n, role in compare.order(len(candidates))]


def evaluate(trials):
    return compare.compare(trials, [500, 500], 30, 4, LIMITS)


class ComparisonTests(unittest.TestCase):
    def test_reverse_start_preserves_pairing_and_baseline_relative_scoring(self):
        original = pairs(*(trial(seconds=s) for s in [11, 12, 13, 14]))
        reversed_rows = [original[i ^ 1] for i in range(len(original))]
        self.assertEqual([t["role"] for t in reversed_rows],
                         ["candidate", "baseline", "baseline", "candidate",
                          "baseline", "candidate", "candidate", "baseline"])
        self.assertEqual(compare.compare(reversed_rows, [500, 500], 30, 4, LIMITS, candidate_first=True),
                         evaluate(original))
        with self.assertRaisesRegex(ValueError, "unbalanced"):
            evaluate(reversed_rows)
        with self.assertRaisesRegex(ValueError, "unbalanced"):
            compare.compare(original, [500, 500], 30, 4, LIMITS, candidate_first=True)

    def test_balanced_order_and_thresholds(self):
        for n in (2, 4, 6, 8, 10):
            roles = [role for _, role in compare.order(n)]
            self.assertEqual(roles[::2].count("baseline"), n // 2)
            for i in range(0, len(roles)-7, 8):
                for slot in range(i, i+4):
                    self.assertNotEqual(roles[slot], roles[slot+4])
        edge = trial(correct=795, group_correct=[395, 400], seconds=1000 / 90,
                     input_tokens=42000, output_tokens=10500)
        self.assertEqual(evaluate(pairs(*[edge] * 4))["verdict"], "pass")

    def test_periodic_delay_balances_across_builds_but_real_slowdown_still_fails(self):
        def simulate(balanced, penalty=1):
            return [dict(trial(seconds=(20 if i % 4 == 2 else 10) *
                               (penalty if role == "candidate" else 1)), pair=n, role=role)
                    for i, (n, role) in enumerate(compare.order(4, counterbalanced=balanced))]
        old = simulate(False)
        self.assertEqual(compare.compare(old, [500, 500], 30, 4, LIMITS,
                                         counterbalanced=False)["verdict"], "review")
        with self.assertRaisesRegex(ValueError, "unbalanced"):
            evaluate(old)
        balanced = evaluate(simulate(True))
        self.assertEqual(balanced["verdict"], "pass")
        self.assertEqual(balanced["metrics"]["items_per_second"]["change"], 0)
        self.assertEqual(evaluate(simulate(True, 1.3))["verdict"], "regression")

    def test_repeated_regressions_and_hidden_group_loss(self):
        for metric, bad in [
            ("accuracy", trial(correct=794, group_correct=[397, 397])),
            ("group_1", trial(group_correct=[390, 410])),
            ("items_per_second", trial(seconds=12)),
            ("input_per_item", trial(input_tokens=43000, output_tokens=7000)),
            ("total_per_item", trial(output_tokens=13000)),
        ]:
            with self.subTest(metric=metric):
                result = evaluate(pairs(bad, bad, bad, bad))
                self.assertEqual(result["verdict"], "regression")
                self.assertEqual([k for k, m in result["metrics"].items()
                                  if m["verdict"] != "pass"], [metric])

    def test_inconsistent_drop_needs_review_and_single_slow_call_is_robust(self):
        slow = trial(seconds=20)
        self.assertEqual(evaluate(pairs(slow, trial(), trial(), trial()))["verdict"], "pass")
        split = evaluate(pairs(slow, slow, trial(), trial()))
        self.assertEqual(split["verdict"], "review")
        self.assertEqual(split["metrics"]["items_per_second"]["breaches"], 2)
        self.assertEqual(evaluate(pairs(slow, slow, slow, trial()))["verdict"], "regression")

    def test_speed_uses_median_duration_and_checks_each_pair(self):
        rows = pairs(*(trial(seconds=s) for s in [8, 10, 16, 30]))
        speed = evaluate(rows)["metrics"]["items_per_second"]
        self.assertAlmostEqual(speed["candidate"], 1000 / 13)
        self.assertEqual(speed["verdict"], "review")
        # A fast outlier can mask three slower pairs in the aggregate.
        rows = pairs(*(trial(seconds=s) for s in [1, 12, 12, 120]))
        for row in rows:
            if row["role"] == "baseline":
                row["seconds"] = [100, 10, 10, 100][row["pair"] - 1]
        speed = evaluate(rows)["metrics"]["items_per_second"]
        self.assertEqual(speed["breaches"], 3)
        self.assertGreater(speed["change"], 0)
        self.assertEqual(speed["verdict"], "review")

    def test_incomplete_or_mismatched_trials_never_pass(self):
        rows = pairs(*[trial()] * 4)
        for change in [dict(meteringComplete=False), dict(error="failed"), dict(limit=3),
                       dict(seconds=float("nan")), dict(seconds=0), dict(correct=801),
                       dict(input_tokens=None), dict(output_tokens=float("nan")),
                       dict(items=500), dict(group_correct=[800]), dict(pair=1)]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                evaluate(rows[:-1] + [rows[-1] | change])
        with self.assertRaises(ValueError):
            evaluate(rows[:-1])

    def test_different_plans_stop_before_inference(self):
        plan = dict(frame="base", expected=["yes"])
        with patch.object(compare.measure, "plan", side_effect=[plan, plan | dict(frame="changed")]):
            with self.assertRaisesRegex(ValueError, "different requests"):
                compare.prepare(b"", {"baseline": ".", "candidate": "."}, {})

    def test_shared_planning_errors_stop_before_inference(self):
        row = dict(question="ok?", text="example", expected="yes")
        raw = json.dumps([row]).encode()
        for item in [row | dict(choices=["yes", "no"]),
                     dict(question="ok?", text="different", choices=["yes", "no"])]:
            frame = json.dumps(dict(params=dict(arguments=dict(items=[item]))))
            with patch.object(compare.measure, "plan", return_value=dict(frame=frame, expected=["yes"])):
                with self.assertRaisesRegex(ValueError, "planned rows"):
                    compare.prepare(raw, {"baseline": ".", "candidate": "."}, {})

    def test_live_exit_codes_and_partial_results_with_fake_trials(self):
        args = ["compare", "examples/questions.json", "--baseline", "other", "--live", "--pause", "0"]
        plan = dict(frame="same", batches=30)
        plans = dict(baseline=plan, candidate=plan)
        bad = trial(correct=780, group_correct=[390, 390])
        failed = trial(error="unavailable", meteringComplete=False)
        for status, code, responses in [
            ("pass", 0, [trial()] * 8),
            ("review", 1, [trial(), bad, bad, trial()] + [trial()] * 4),
            ("regression", 1, [trial(), bad, bad, trial(), bad, trial(), trial(), bad]),
            ("incomplete", 2, [trial(), failed]),
        ]:
            with (self.subTest(status=status), patch.object(sys, "argv", args),
                  patch.object(sys, "stdout", io.StringIO()) as stdout,
                  patch.object(sys, "stderr", io.StringIO()),
                  patch.object(compare, "digest", return_value="same"),
                  patch.object(compare, "prepare", return_value=(plans, [500, 500], None)),
                  patch.object(compare.measure, "trial", side_effect=[r.copy() for r in responses])):
                self.assertEqual(compare.main(), code)
                report = json.loads(stdout.getvalue())
                self.assertEqual(report["verdict"], status)
                self.assertEqual(len(report["trials"]), len(responses))
                self.assertEqual("metrics" in report, status != "incomplete")

    def test_private_labels_and_questions_stay_local(self):
        raw = json.dumps([dict(question="private", text="secret", expected="yes")]).encode()
        _, counts, score = compare.prepare(raw, {"baseline": ".", "candidate": "."}, os.environ)
        self.assertEqual(counts, [1])
        self.assertEqual(score(["no"]), {"group_correct": [0]})
        with self.assertRaisesRegex(compare.measure.TrialError, "Invalid label"):
            score(["neither"])

    def test_spacing_counts_work_and_reports_total_time_without_changing_scores(self):
        args = ["compare", "examples/questions.json", "--baseline", "other", "--live",
                "--pairs", "2", "--pause", "10", "--min-start-interval", "32"]
        plan = dict(frame="same", batches=30)
        plans = dict(baseline=plan, candidate=plan)
        clock = 100
        durations = iter([16, 28, 40, 16])

        def advance(seconds):
            nonlocal clock
            clock += seconds

        def measured(*args, **kwargs):
            duration = next(durations)
            advance(duration)
            return trial(seconds=duration - 4)

        with (patch.object(sys, "argv", args),
              patch.object(sys, "stdout", io.StringIO()) as stdout,
              patch.object(sys, "stderr", io.StringIO()),
              patch.object(compare, "digest", return_value="same"),
              patch.object(compare, "prepare", return_value=(plans, [500, 500], None)),
              patch.object(compare.measure, "trial", side_effect=measured),
              patch.object(compare, "time") as timer):
            timer.monotonic.side_effect = lambda: clock
            timer.sleep.side_effect = advance
            self.assertEqual(compare.main(), 1)
        report = json.loads(stdout.getvalue())
        self.assertEqual(report["min_start_interval_seconds"], 32)
        self.assertEqual([t["trial_start_seconds"] for t in report["trials"]], [0, 32, 70, 120])
        self.assertEqual(report["elapsed_seconds"], 136)
        self.assertAlmostEqual(report["wall_items_per_second"], 4000 / 136)
        speed = report["metrics"]["items_per_second"]
        self.assertAlmostEqual(speed["candidate"], 1000 / 30)
        self.assertEqual(speed["verdict"], "regression")

    def test_plan_is_offline_and_live_abbreviations_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            # A separate trusted source tree for offline planning.
            import shutil
            root = Path(temp)
            for path in ("src", "benchmarks"):
                shutil.copytree(path, root / path)
            shutil.copy("package.json", root)
            args = ["compare", "examples/questions.json", "--baseline", temp, "--candidate-first"]
            with patch.object(sys, "argv", args), patch.object(sys, "stdout", io.StringIO()) as stdout, \
                    patch.object(compare.measure, "trial") as run:
                self.assertEqual(compare.main(), 0)
                report = json.loads(stdout.getvalue())
                self.assertEqual(report["verdict"], "plan")
                self.assertTrue(report["candidate_first"])
                self.assertTrue(report["counterbalanced"])
                self.assertEqual(report["min_start_interval_seconds"], 0)
                self.assertNotIn("elapsed_seconds", report)
                self.assertEqual(report["group_sizes"], [2, 1])
                self.assertNotIn("deadline", stdout.getvalue())
                run.assert_not_called()
            for extra in [["--liv"], ["--pairs", "3"], ["--speed-pct", "nan"], ["--pause", "-1"],
                          ["--min-start-interval", "-1"], ["--min-start-interval", "inf"]]:
                with patch.object(sys, "argv", args + extra), patch.object(sys, "stderr", io.StringIO()), \
                        self.assertRaises(SystemExit) as caught:
                    compare.main()
                self.assertEqual(caught.exception.code, 2)
