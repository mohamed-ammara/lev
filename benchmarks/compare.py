"""Compare two trusted Lev trees on the same data. Inference requires --live."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
from statistics import mean, median
import sys
import time

if __package__:
    from . import measure
else:
    import measure


def order(pairs, *, candidate_first=False, counterbalanced=True):
    roles = ("candidate", "baseline") if candidate_first else ("baseline", "candidate")
    for i in range(pairs):
        # Two adjacent pairs form ABBA. Mirror the next block (BAAB)
        # so a slowdown every fourth call doesn't always hit one build.
        reverse = i % 2 == 1
        if counterbalanced and (i // 2) % 2:
            reverse = not reverse
        for role in (reversed(roles) if reverse else roles):
            yield i + 1, role


def prepare(raw, roots, env):
    plans = {k: measure.plan(raw, cwd=root, env=env) for k, root in roots.items()}
    base = plans["baseline"]
    other = plans["candidate"]
    if base["frame"] != other["frame"] or base["expected"] != other["expected"]:
        raise ValueError("The builds planned different requests or answers")
    items = json.loads(base["frame"])["params"]["arguments"]["items"]
    rows = json.loads(raw)
    # Agreement between the two planners alone cannot detect a shared row
    # permutation or an extra field leaking into the inference request.
    if (not items or len(items) != len(rows) or base["expected"] != [r["expected"] for r in rows]
            or any(item != dict(question=r["question"], text=r["text"], choices=r.get("choices", ["yes", "no"]))
                   for item, r in zip(items, rows))):
        raise ValueError("The planned rows do not match the evaluation dataset")
    # Anonymous group IDs follow first occurrence. Keep labels and prompts local.
    groups = {}
    indices = []
    counts = []
    for item in items:
        key = (item["question"], tuple(item["choices"]))
        if key not in groups:
            groups[key] = len(groups)
            counts.append(0)
        indices.append(groups[key])
        counts[groups[key]] += 1

    def score(labels):
        correct = [0] * len(groups)
        for item, index, actual, expected in zip(items, indices, labels, base["expected"], strict=True):
            if actual not in item["choices"]:
                raise measure.TrialError("Invalid label for choice set")
            correct[index] += int(actual == expected)
        return {"group_correct": correct}

    return plans, counts, score


def check(trial, workers, counts):
    if trial["error"] or not trial["meteringComplete"]:
        raise ValueError("Trial failed or usage is incomplete")
    if trial["items"] != sum(counts) or trial["limit"] != workers:
        raise ValueError("Unexpected row or worker count")
    if not math.isfinite(trial["seconds"]) or trial["seconds"] <= 0:
        raise ValueError("Invalid duration")
    if (any(type(trial[k]) is not int for k in ("input_tokens", "output_tokens"))
            or trial["input_tokens"] <= 0 or trial["output_tokens"] < 0):
        raise ValueError("Invalid token totals")
    scores = trial["group_correct"]
    if (len(scores) != len(counts) or sum(scores) != trial["correct"]
            or any(not 0 <= score <= n for score, n in zip(scores, counts))):
        raise ValueError("Inconsistent scores")


def compare(trials, counts, workers, pairs, limits, *, candidate_first=False, counterbalanced=True):
    expected = order(pairs, candidate_first=candidate_first, counterbalanced=counterbalanced)
    if [(t["pair"], t["role"]) for t in trials] != list(expected):
        raise ValueError("Incomplete or unbalanced comparison")
    for t in trials:
        check(t, workers, counts)
    base, candidate = ([t for t in trials if t["role"] == k] for k in ("baseline", "candidate"))
    metrics = {}

    def assess(name, value, tolerance, *, relative=False, cost=False, aggregate=mean):
        def delta(a, b):
            return (b - a) * 100 / a if relative else b - a

        def breach(change):
            return (change if cost else -change) > tolerance + 1e-9

        a, b = [value(t) for t in base], [value(t) for t in candidate]
        left, right = aggregate(a), aggregate(b)
        change = delta(left, right)
        changes = [delta(x, y) for x, y in zip(a, b, strict=True)]
        hits = sum(map(breach, changes))
        repeated = hits * 4 >= pairs * 3
        verdict = "pass"
        if breach(change) and repeated:
            verdict = "regression"
        elif breach(change) or repeated:
            verdict = "review"
        metrics[name] = dict(baseline=left, candidate=right, change=change, tolerance=tolerance,
                             unit="percent" if relative else "pp", paired_changes=changes,
                             breaches=hits, verdict=verdict)

    n = sum(counts)
    assess("accuracy", lambda t: 100 * t["correct"] / n, limits["accuracy"])
    for i, size in enumerate(counts):
        assess(f"group_{i+1}", lambda t: 100 * t["group_correct"][i] / size, limits["group"])
    # Use the reciprocal of median call time, including for even pair counts.
    assess("items_per_second", lambda t: n / t["seconds"], limits["speed"], relative=True,
           aggregate=lambda rates: 1 / median(1 / rate for rate in rates))
    assess("input_per_item", lambda t: t["input_tokens"] / n, limits["tokens"], relative=True, cost=True)
    assess("total_per_item", lambda t: (t["input_tokens"] + t["output_tokens"]) / n,
           limits["tokens"], relative=True, cost=True)
    statuses = {m["verdict"] for m in metrics.values()}
    return dict(metrics=metrics, verdict=next(s for s in ("regression", "review", "pass") if s in statuses))


def digest(root):
    sha = hashlib.sha256()
    for path in [root / "package.json", *sorted((root / "src").glob("*.mjs"))]:
        sha.update(path.name.encode())
        sha.update(hashlib.sha256(path.read_bytes()).digest())
    return sha.hexdigest()


def run(args, report):
    roots = dict(baseline=args.baseline.resolve(), candidate=args.candidate.resolve())
    if roots["baseline"] == roots["candidate"]:
        raise ValueError("Choose separate baseline and candidate trees")
    raw = args.dataset.read_bytes()
    env = dict(os.environ, LUNA_MAX_WORKERS=str(args.workers), LUNA_REQUIRE_CLEAN_PROFILE="1",
               LUNA_SERVICE_TIER="standard", LUNA_STATS="0", LUNA_CACHE_DIR="")
    plans, counts, score = prepare(raw, roots, env)
    limits = dict(accuracy=args.accuracy_pp, group=args.group_pp, speed=args.speed_pct, tokens=args.tokens_pct)
    versions = {k: digest(root) for k, root in roots.items()}
    report.update(dataset_sha256=hashlib.sha256(raw).hexdigest(), builds=versions, group_sizes=counts,
                  request_sha256=hashlib.sha256(plans["baseline"]["frame"].encode()).hexdigest(),
                  workers=args.workers, tier="standard", pairs=args.pairs, pause_seconds=args.pause, limits=limits,
                  min_start_interval_seconds=args.min_start_interval,
                  candidate_first=args.candidate_first, counterbalanced=True,
                  batches={k: v["batches"] for k, v in plans.items()}, trials=[])
    if not args.live:
        report.update(verdict="plan")
        return 0
    first_start = previous_start = None
    for pair, role in order(args.pairs, candidate_first=args.candidate_first):
        if previous_start is not None:
            # The interval includes the previous trial's work and teardown.
            # Keep the requested post-trial pause even after a long call.
            remaining = args.min_start_interval - (time.monotonic() - previous_start)
            time.sleep(max(args.pause, remaining))
        if digest(roots[role]) != versions[role]:
            raise ValueError("Build changed during comparison")
        print(f"Pair {pair}/{args.pairs} {role}", file=sys.stderr, flush=True)
        previous_start = time.monotonic()
        if first_start is None:
            first_start = previous_start
        trial = measure.trial(plans[role], cwd=roots[role], env=env, score=score)
        report["elapsed_seconds"] = time.monotonic() - first_start
        trial.update(pair=pair, role=role, trial_start_seconds=previous_start - first_start)
        report["trials"].append(trial)
        check(trial, args.workers, counts)
        if digest(roots[role]) != versions[role]:
            raise ValueError("Build changed during comparison")
        print(f"{trial['correct']}/{trial['items']} in {trial['seconds']:.2f}s", file=sys.stderr, flush=True)
    report.update(compare(report["trials"], counts, args.workers, args.pairs, limits,
                          candidate_first=args.candidate_first))
    report["wall_items_per_second"] = sum(t["items"] for t in report["trials"]) / report["elapsed_seconds"]
    return 0 if report["verdict"] == "pass" else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("--baseline", required=True, type=Path, help="trusted baseline source directory")
    parser.add_argument("--candidate", type=Path, default=Path.cwd(), help="trusted source directory (default cwd)")
    parser.add_argument("--pairs", type=int, default=4, help="positive even number of pairs")
    parser.add_argument("--candidate-first", action="store_true",
                        help="reverse the starting order while preserving baseline-relative scoring")
    parser.add_argument("--workers", type=int, default=30)
    parser.add_argument("--pause", type=float, default=10, help="minimum seconds after each trial (default 10)")
    parser.add_argument("--min-start-interval", type=float, default=0,
                        help="minimum seconds between trial starts, including the pause (default 0)")
    parser.add_argument("--accuracy-pp", type=float, default=0.5)
    parser.add_argument("--group-pp", type=float, default=1)
    parser.add_argument("--speed-pct", type=float, default=10)
    parser.add_argument("--tokens-pct", type=float, default=5)
    parser.add_argument("--live", action="store_true", help="consume Codex usage for both builds")
    args = parser.parse_args()
    if args.pairs < 2 or args.pairs % 2 or not 1 <= args.workers <= 50:
        parser.error("Use an even number of pairs and 1–50 workers")
    if not all(math.isfinite(x) and x >= 0 for x in (
            args.pause, args.min_start_interval, args.accuracy_pp, args.group_pp, args.speed_pct, args.tokens_pct)):
        parser.error("Timing and thresholds must be finite and nonnegative")
    report = {}
    try:
        code = run(args, report)
    except (ValueError, OSError, OverflowError) as error:
        report.update(verdict="incomplete", error=str(error) if type(error) is ValueError else "Cannot run comparison")
        code = 2
    print(json.dumps(report, indent=2, allow_nan=False))
    return code


if __name__ == "__main__":
    sys.exit(main())
