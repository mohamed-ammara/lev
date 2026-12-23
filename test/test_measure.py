"""Offline tests for the optional Python measurement script."""
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from benchmarks import measure


class MeasurementTests(unittest.TestCase):
    def test_confusions_keep_choice_order_and_question_groups_private(self):
        a, b = "private-a", "private-b"
        row = dict(text="private text", question="private question", choices=[a, b], expected=a)
        rows = [row, row | dict(choices=[b, a]), row, row | dict(question="other"), row]
        score = measure.confusion_scorer(measure.plan(json.dumps(rows).encode()))
        result = score([b, b, b, a, a])
        self.assertEqual(result["confusions"], [
            dict(first_row=0, items=3, correct=1, errors=[dict(expected=0, predicted=1, count=2)],
                 by_choice=[dict(index=0, expected=3, predicted=1, correct=1),
                            dict(index=1, expected=0, predicted=2, correct=0)]),
            dict(first_row=1, items=1, correct=0, errors=[dict(expected=1, predicted=0, count=1)],
                 by_choice=[dict(index=0, expected=0, predicted=1, correct=0),
                            dict(index=1, expected=1, predicted=0, correct=0)]),
            dict(first_row=3, items=1, correct=1, errors=[],
                 by_choice=[dict(index=0, expected=1, predicted=1, correct=1)]),
        ])
        self.assertNotIn("private", json.dumps(result))
        with self.assertRaisesRegex(measure.TrialError, "^Invalid label for choice set$"):
            score([a, b, "private-invalid", a, a])

    def test_only_safe_reasons_reach_the_report(self):
        messages = ["Luna timed out"]
        for reply, reason in [
            ({"id": 1, "error": {"code": -32000, "message": "private"}}, "queue full"),
            ({"id": 1, "result": {"isError": True, "content": [{"text": "Luna timed out"}]}}, "timed out"),
            ({"id": 1, "result": {"isError": True, "content": [{"text": "private"}]}}, "Unrecognized"),
            ({"id": 2, "result": {"content": ["private"]}}, "response ID"),
            ({"id": True, "result": {}}, "response ID"),
            ({"id": 1, "result": None}, "invalid result"),
        ]:
            with self.assertRaisesRegex(measure.TrialError, reason) as caught:
                measure.response(json.dumps(reply).encode(), "tools/call", 1, messages)
            self.assertNotIn("private", str(caught.exception))
        with self.assertRaisesRegex(measure.TrialError, "invalid JSON"):
            measure.response(b"private", "tools/call", 1, messages)
        with self.assertRaisesRegex(measure.TrialError, "stopped"):
            measure.response(b"", "tools/call", 1, messages)

    def test_recovered_attempt_does_not_count_as_an_extra_batch(self):
        usage = dict(input_tokens=19, cached_input_tokens=2, output_tokens=3)
        event = dict(batch_failure="Codex worker stream failed", batch=1, worker=1,
                     attempt=1, phase="initialize", elapsed_ms=104, retry=True)
        records = [event | dict(secret="private"), event | dict(batch_failure="private"),
                   event | dict(phase="private"), event | dict(worker=True), usage]
        log = [json.dumps(row).encode() for row in records]
        report = measure.metering(log, 1, [event["batch_failure"]])
        self.assertEqual(report["batch_failures"], [event])
        self.assertTrue(report["meteringComplete"])
        self.assertEqual(report["input_tokens"], 19)
        failed = measure.metering(log, 1, [event["batch_failure"]], failed=True)
        self.assertFalse(failed["meteringComplete"])
        self.assertIsNone(failed["input_tokens"])

    def test_failed_trial_emits_json_and_exits_nonzero(self):
        # Run the actual measurement CLI and Lev with the offline app-server fixture.
        with tempfile.TemporaryDirectory() as root:
            home = Path(root)
            exe = home / ("app/resources/codex.exe" if os.name == "nt" else "codex")
            exe.parent.mkdir(parents=True, exist_ok=True)
            exe.touch(mode=0o755)
            dataset = home / "sample.json"
            row = dict(question="private", text="ok", expected="yes")
            dataset.write_text(json.dumps([row | dict(text="bad")] + [row] * 25))
            env = dict(os.environ, HOME=root, USERPROFILE=root, CODEX_HOME="",
                       LUNA_REQUIRE_CLEAN_PROFILE="0", LUNA_MAX_WORKERS="2",
                       NODE_OPTIONS="--import=./test/mock-codex.mjs", FAKE_CODEX="ok")
            proc = subprocess.run([sys.executable, "-B", "benchmarks/measure.py", str(dataset), "--live"],
                                  env=env, capture_output=True, timeout=30)
        self.assertEqual(proc.returncode, 1, proc.stderr)
        self.assertNotIn(b"private", proc.stderr)
        self.assertNotIn(b"Traceback", proc.stderr)
        report = json.loads(proc.stdout)
        self.assertEqual(report["error"], "tools/call: Invalid batch JSON")
        self.assertGreater(report["seconds"], 0)
        self.assertIsNone(report["correct"])
        self.assertFalse(report["meteringComplete"])
        self.assertIsNone(report["input_tokens"])
        self.assertEqual((report["expected_batches"], report["metered_batches"]), (2, 2))
        self.assertEqual(report["failed_metered_batches"], 1)
        failure, = report["batch_failures"]
        self.assertEqual((failure["batch"], failure["worker"], failure["phase"]), (1, 1, "decode"))
        self.assertFalse(failure["retry"])

    def test_missing_invalid_or_partial_records_suppress_all_totals(self):
        good = dict(input_tokens=19, cached_input_tokens=2, output_tokens=3)
        record = json.dumps(good).encode()
        cases = [[], [b'{"input_tokens":'], [b'{"input_tokens":19}'],
                 [record, b'{"meter_dropped":1}'],
                 [json.dumps(good | {"failed": True}).encode()]]
        for change in (dict(input_tokens=True), dict(cached_input_tokens=20),
                       dict(output_tokens=-1), dict(input_tokens=2**53)):
            cases.append([json.dumps(good | change).encode()])
        for invalid in cases:
            report = measure.metering([record, *invalid], 2)
            self.assertFalse(report["meteringComplete"])
            for key in good:
                self.assertIsNone(report[key])
        complete = measure.metering([record, record], 2)
        self.assertTrue(complete["meteringComplete"])
        self.assertEqual(complete["input_tokens"], 38)

    @patch.dict(os.environ, LUNA_MAX_WORKERS="10")
    def test_shared_planner_and_compact_unicode(self):
        row = dict(text="\u4e2d" * 30000, question="?", expected="yes")
        workload = measure.plan(json.dumps([row] * 50).encode())
        self.assertEqual(workload["batches"], 50)
        self.assertLess(len(workload["frame"].encode()), 8 * 1024**2)
        for rows in ([row | dict(expected="impossible")], [row] * 100):
            with self.assertRaises(ValueError):
                measure.plan(json.dumps(rows).encode())

    def test_access_denied_and_exiting_process(self):
        root = Mock()
        root.children.side_effect = measure.psutil.NoSuchProcess(42)
        root.memory_full_info.side_effect = measure.psutil.AccessDenied(42)
        self.assertEqual(measure.sample(root), (0, 0, 0, False))

    @patch.object(measure.time, "sleep")
    @patch.object(measure, "sample", return_value=(1, 2, 3, True))
    def test_instant_response_still_has_a_sample(self, sample, sleep):
        replies = [
            {"id": 0, "result": {}},
            {"id": 2, "result": {"tools": [
                {"name": "batch_judge", "description": "Worker limit: 10."}]}},
            {"id": 1, "result": {"structuredContent": {"labels": ["yes"]}}},
        ]
        output = b"".join(json.dumps(r).encode() + b"\n" for r in replies)
        server = SimpleNamespace(pid=os.getpid(), stdin=io.BytesIO(), stdout=io.BytesIO(output),
                                 poll=lambda: None)
        workload = dict(expected=["yes"], frame='{"id":1}')
        result = measure.measure(server, workload, 0.05)
        self.assertGreaterEqual(result["samples"], 1)
        self.assertEqual(result["correct"], 1)
        self.assertTrue(result["sampling_complete"])

        # Emulate EOF during shutdown while poll() still reports a live server.
        server.stdout = io.BytesIO(b"".join(output.splitlines(keepends=True)[:2]))
        interrupted = measure.measure(server, workload, 0.05)
        self.assertIn("stopped", interrupted["error"])
        self.assertFalse(interrupted["sampling_complete"])
        self.assertIsNone(interrupted["retained_private_MiB"])

    def run_mock_measurement(self, *flags, expected="yes", mode="ok"):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            fake = home / ("app/resources/codex.exe" if os.name == "nt" else "codex")
            fake.parent.mkdir(exist_ok=True, parents=True)
            fake.touch(mode=0o755)
            data = home / "sample.json"
            data.write_text(json.dumps([dict(question="private-question", text="ok", expected=expected)]))
            env = dict(os.environ, USERPROFILE=tmp, HOME=tmp, CODEX_HOME="",
                       LUNA_REQUIRE_CLEAN_PROFILE="0", LUNA_MAX_WORKERS="1", LUNA_STATS="1",
                       NODE_OPTIONS="--import=./test/mock-codex.mjs", FAKE_CODEX=mode)
            proc = subprocess.run([sys.executable, "-B", "benchmarks/measure.py", str(data),
                                   "--live", *flags], env=env, timeout=30, capture_output=True)
            self.assertFalse((home / ".lev/usage.jsonl").exists())
            self.assertNotIn(b"private-question", proc.stdout)
            return proc

    def test_confusions_cli_uses_default_choice_indices(self):
        diagnostic = self.run_mock_measurement("--confusions", expected="no")
        self.assertEqual(diagnostic.returncode, 0, diagnostic.stderr)
        group, = json.loads(diagnostic.stdout)["confusions"]
        self.assertEqual(group["errors"], [dict(expected=1, predicted=0, count=1)])
        self.assertEqual(group["by_choice"], [
            dict(index=0, expected=0, predicted=1, correct=0),
            dict(index=1, expected=1, predicted=0, correct=0)])

    def test_back_to_back_calls_on_one_lev_server(self):
        proc = self.run_mock_measurement("--calls", "3")
        missing = self.run_mock_measurement("--calls", "3", mode="no-meter")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        report = json.loads(proc.stdout)
        self.assertNotIn("confusions", report)
        self.assertEqual((report["calls_completed"], report["items"], report["correct"]), (3, 3, 3))
        self.assertEqual(report["metered_batches"], 3)
        self.assertEqual(report["input_tokens"], 57)
        first, second, last = report["call_results"]
        self.assertEqual(first["start_seconds"], 0)
        self.assertGreaterEqual(second["start_seconds"], first["seconds"])
        total = last["start_seconds"] + last["seconds"]
        self.assertAlmostEqual(report["sustained_items_per_second"], 3/total)
        self.assertAlmostEqual(report["warm_items_per_second"], 2/(total-first["seconds"]))
        self.assertEqual(missing.returncode, 1)
        partial = json.loads(missing.stdout)
        self.assertEqual(partial["calls_completed"], 3)
        self.assertFalse(partial["meteringComplete"])
        self.assertIsNone(partial["sustained_items_per_second"])
        self.assertIsNone(partial["warm_items_per_second"])
        self.assertIsNone(partial["latency"])

    def test_slow_calls_remain_visible_and_gaps_count_toward_throughput(self):
        report = dict(meteringComplete=True, calls_completed=4, items_per_call=1000,
                      items=4000, seconds=69, call_results=[dict(seconds=n) for n in (12, 11, 29, 14)])
        measure.summarize_series(report, 4)
        self.assertEqual(report["latency"]["median_seconds"], 13)
        self.assertEqual(report["latency"]["max_seconds"], 29)
        self.assertEqual(report["latency"]["slowest_call"], 3)
        self.assertGreater(report["latency"]["stdev_seconds"], 8)
        self.assertAlmostEqual(report["sustained_items_per_second"], 4000/69)
        self.assertAlmostEqual(report["warm_items_per_second"], 3000/57)

    @patch.object(measure.time, "sleep")
    @patch.object(measure, "sample", return_value=(1, 2, 3, True))
    def test_series_rejects_stale_replies_and_keeps_prior_timings(self, sample, sleep):
        replies = [{"id": 0, "result": {}}, {"id": 2, "result": {"tools": [
            {"name": "batch_judge", "description": "Worker limit: 10."}]}}] + [
            {"id": 1, "result": {"structuredContent": {"labels": ["yes"]}}}] * 2
        server = SimpleNamespace(pid=os.getpid(), stdin=io.BytesIO(), poll=lambda: None,
                                 stdout=io.BytesIO(b"".join(json.dumps(r).encode()+b"\n" for r in replies)))
        frame = '{"jsonrpc":"2.0","id":1,"params":{"id":1}}'
        report = measure.measure(server, dict(expected=["yes"], frame=frame), 0.05, calls=4)
        sent = [json.loads(x) for x in server.stdin.getvalue().splitlines()[3:]]
        self.assertEqual([s["id"] for s in sent], [1, 3])
        self.assertEqual(sent[0]["params"], sent[1]["params"])
        self.assertEqual(report["calls_completed"], 1)
        self.assertIn("unexpected response ID", report["error"])
        self.assertIsNone(report["correct"])

    def test_live_flag_and_timeouts_are_checked_before_planning(self):
        for args in [["--l"], ["--liv"], ["--live", "--calls", "0"], ["--live", "--calls", "101"],
                     ["--live", "--calls", "2", "--confusions"],
                     ["--live", "--discovery-timeout", "0"],
                     ["--live", "--call-timeout", "nan"], ["--live", "--call-timeout", "inf"]]:
            with self.subTest(args=args), patch.object(measure, "plan") as plan, \
                    patch.object(sys, "argv", ["measure", "examples/questions.json", *args]), \
                    patch.object(sys, "stderr", io.StringIO()), self.assertRaises(SystemExit) as exc:
                measure.main()
            self.assertEqual(exc.exception.code, 2)
            plan.assert_not_called()

    def test_stalled_discovery_and_call_emit_incomplete_reports(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            fake = home / ("app/resources/codex.exe" if os.name == "nt" else "codex")
            fake.parent.mkdir(exist_ok=True, parents=True)
            fake.touch(mode=0o755)
            data = home / "sample.json"
            data.write_text(json.dumps([dict(question="private", text="hang", expected="yes")]))
            scratch = home / "temp"
            scratch.mkdir()
            for stage, option, seconds in [("discovery", "--discovery-timeout", "0.5"),
                                           ("tools/call", "--call-timeout", "1.5")]:
                with self.subTest(stage=stage):
                    env = dict(os.environ, USERPROFILE=tmp, HOME=tmp, CODEX_HOME="",
                               TMPDIR=str(scratch), TEMP=str(scratch), TMP=str(scratch),
                               LUNA_REQUIRE_CLEAN_PROFILE="0", LUNA_MAX_WORKERS="1",
                               NODE_OPTIONS="--import=./test/mock-codex.mjs",
                               FAKE_CODEX="stall-discovery" if stage == "discovery" else "ok")
                    proc = subprocess.run([sys.executable, "-B", "benchmarks/measure.py",
                                           str(data), "--live", option, seconds],
                                          env=env, timeout=20, capture_output=True)
                    self.assertEqual(proc.returncode, 1, proc.stderr)
                    self.assertNotIn(b"Traceback", proc.stderr)
                    self.assertFalse(list(scratch.glob("lev-*")))
                    report = json.loads(proc.stdout)
                    self.assertEqual(report["error"], f"{stage}: timed out after {seconds} seconds")
                    self.assertIsNone(report["correct"])
                    self.assertIsNone(report["input_tokens"])
                    self.assertFalse(report["meteringComplete"])
                    self.assertFalse(report["sampling_complete"])
                    self.assertIsNone(report.get("retained_private_MiB"))
                    if stage == "discovery":
                        self.assertIsNone(report["seconds"])
                    else:
                        self.assertGreaterEqual(report["seconds"], 1.4)
                        self.assertGreater(report["samples"], 0)
