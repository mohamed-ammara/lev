"""Measure one or more live MCP calls on one server. Requires Python 3.11+ and psutil."""
import argparse
from collections import Counter
from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import math
import os
from pathlib import Path
from statistics import median, stdev
import subprocess
import sys
import tempfile
import threading
import time

import psutil


def sample(root, observed=None):
    rss = private = workers = 0
    complete = True
    try:
        children = root.children(recursive=True)
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        children = []
        complete = False
    for proc in [root, *children]:
        try:
            info = proc.memory_full_info()
            if proc.name().lower() in ("codex", "codex.exe"):
                workers += 1
                if observed is not None:
                    observed.add(proc.pid)
            rss += info.rss
            private += info.uss
        except psutil.NoSuchProcess:
            continue
        except psutil.AccessDenied:
            complete = False
    return private / 2**20, rss / 2**20, workers, complete


def plan(raw, *, cwd=None, env=None):
    # Node validates both labels and byte budgets, then prepares the wire frame.
    result = subprocess.run(["node", "benchmarks/run.mjs", "-", "--plan"],
                            cwd=cwd, env=env, input=raw, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        raise ValueError("Invalid dataset or worker limit. Run the offline Node benchmark for details.")
    return json.loads(result.stdout)


def metering(log, expected, public_messages=(), failed=False):
    keys = ("input_tokens", "cached_input_tokens", "output_tokens")
    totals = dict.fromkeys(keys, 0)
    count = 0
    failed_count = 0
    valid = True
    failures = []
    for line in log:
        if line.startswith(b'{"meter_dropped"'):
            valid = False
            continue
        if line.startswith(b'{"batch_failure"'):
            try:
                event = json.loads(line)
            except (ValueError, RecursionError):
                continue
            # Never copy arbitrary stderr fields or worker diagnostics into reports.
            if (event.get("batch_failure") in public_messages
                    and event.get("phase") in ("startup", "initialize", "thread", "turn", "decode")
                    and type(event.get("retry")) is bool
                    and all(type(event.get(k)) is int for k in ("batch", "worker", "attempt", "elapsed_ms"))
                    and 1 <= event["batch"] <= expected and 1 <= event["worker"] <= 50
                    and event["attempt"] in (1, 2) and event["elapsed_ms"] >= 0):
                failures.append({k: event[k] for k in (
                    "batch_failure", "batch", "worker", "attempt", "phase", "elapsed_ms", "retry")})
            continue
        if not line.startswith(b'{"input_tokens"'):
            continue
        try:
            record = json.loads(line)
        except (ValueError, RecursionError):
            valid = False
            continue
        if (type(record.get("failed", False)) is not bool
                or not all(type(record.get(k)) is int and 0 <= record[k] <= 2**53-1 for k in keys)
                or record["cached_input_tokens"] > record["input_tokens"]):
            valid = False
            continue
        for key in keys:
            totals[key] += record[key]
        count += 1
        failed_count += int(record.get("failed", False))
    complete = (not failed and not failed_count and valid and count == expected
                and all(n <= 2**53-1 for n in totals.values()))
    return dict(expected_batches=expected, metered_batches=count, meteringComplete=complete,
                failed_metered_batches=failed_count,
                batch_failures=failures,
                **(totals if complete else dict.fromkeys(keys)))


class TrialError(RuntimeError):
    pass


def response(line, method, number, public_messages):
    if not line:
        raise TrialError(f"{method}: Lev stopped before replying")
    try:
        reply = json.loads(line)
    except (ValueError, RecursionError):
        raise TrialError(f"{method}: invalid JSON response") from None
    if not isinstance(reply, dict) or type(reply.get("id")) is not int or reply["id"] != number:
        raise TrialError(f"{method}: unexpected response ID")
    if "error" in reply:
        error = reply["error"]
        code = error.get("code") if isinstance(error, dict) else None
        reason = {
            -32700: "Parse error", -32600: "Invalid request", -32601: "Unknown method",
            -32602: "Invalid parameters", -32000: "Lev queue full. Retry later.",
            -32002: "Complete MCP initialization first",
        }.get(code, "Unknown RPC error") if type(code) is int else "Invalid RPC error"
        raise TrialError(f"{method}: {reason}")
    result = reply.get("result")
    if not isinstance(result, dict):
        raise TrialError(f"{method}: invalid result")
    if result.get("isError"):
        content = result.get("content")
        first = content[0] if isinstance(content, list) and content else None
        message = first.get("text") if isinstance(first, dict) else None
        reason = message if message in public_messages else "Unrecognized Lev error"
        raise TrialError(f"{method}: {reason}")
    return result


def stop_tree(server):
    # Workers may run in separate process groups. Capture descendants before
    # stopping the owned server, while the parent relationship still exists.
    if server.poll() is not None:
        return
    try:
        children = psutil.Process(server.pid).children(recursive=True)
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        children = []
    server.kill()
    for child in reversed(children):
        try:
            child.kill()
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            pass


@contextmanager
def deadline(server, seconds, stage):
    # Interrupt both a blocked write and a blocked readline on Windows and POSIX.
    expired = threading.Event()

    def interrupt():
        expired.set()
        stop_tree(server)

    timer = threading.Timer(seconds, interrupt)
    timer.start()
    try:
        yield
    finally:
        timer.cancel()
        timer.join()
        if expired.is_set():
            raise TrialError(f"{stage}: timed out after {seconds:g} seconds") from None


def measure(server, workload, interval, discovery_timeout=30, call_timeout=None, *, score=None, calls=1):
    def send(method, params, number=None, frame=None):
        if frame is None:
            message = dict(jsonrpc="2.0", method=method, params=params)
            if number is not None:
                message["id"] = number
            frame = json.dumps(message, ensure_ascii=False, separators=(",", ":"))
        try:
            server.stdin.write(frame.encode("utf8") + b"\n")
            server.stdin.flush()
            if number is not None:
                return response(server.stdout.readline(), method, number, workload.get("publicMessages", ()))
        except OSError:
            raise TrialError(f"{method}: Lev pipe failed") from None

    with deadline(server, discovery_timeout, "discovery"):
        hello = send("initialize", dict(protocolVersion="2025-11-25", capabilities={},
                                       clientInfo=dict(name="measure", version="1")), 0)
        send("notifications/initialized", {})
        tools = send("tools/list", {}, 2).get("tools")
    try:
        description = next(t["description"] for t in tools if t["name"] == "batch_judge")
        limit = int(description.split("Worker limit: ")[1].rstrip("."))
        if not 1 <= limit <= 50:
            raise ValueError
    except (TypeError, ValueError, AttributeError, IndexError, KeyError, StopIteration):
        raise TrialError("tools/list: invalid batch_judge description") from None
    expected = workload["expected"]
    if call_timeout is None:
        waves = math.ceil(workload.get("batches", 1) / limit)
        call_timeout = max(360, 310 * waves)
    try:
        root = psutil.Process(server.pid)
    except psutil.NoSuchProcess:
        raise TrialError("Lev stopped before measurement") from None
    time.sleep(2)
    idle = sample(root)
    samples = 0
    peaks = (0, 0, 0)
    complete = True
    stop = threading.Event()
    observed = set()

    def monitor():
        nonlocal samples, peaks, complete
        while True:
            reading = sample(root, observed)
            peaks = tuple(max(a, b) for a, b in zip(peaks, reading[:3]))
            complete &= reading[3]
            samples += 1
            if stop.wait(interval):
                break

    # Preserve the Node planner's exact wire encoding. Only the top-level
    # request ID changes. Discovery already used IDs 0 and 2.
    prefix, separator, suffix = workload["frame"].partition('"id":1')
    if calls > 1 and not separator:
        raise TrialError("Unexpected request frame")
    series = []
    scores = {}
    with ThreadPoolExecutor(max_workers=1) as pool:
        task = pool.submit(monitor)
        error = None
        start = time.perf_counter()
        try:
            for i in range(calls):
                number = i + 2 if i else 1
                frame = prefix + f'"id":{number}' + suffix if i else workload["frame"]
                began = time.perf_counter() if i else start
                with deadline(server, call_timeout, "tools/call"):
                    result = send("tools/call", None, number, frame)
                end = time.perf_counter()
                content = result.get("structuredContent")
                labels = content.get("labels") if isinstance(content, dict) else None
                if (not isinstance(labels, list) or len(labels) != len(expected)
                        or not all(isinstance(label, str) for label in labels)):
                    raise TrialError("tools/call: invalid label list")
                correct = sum(label == target for label, target in zip(labels, expected, strict=True))
                series.append(dict(start_seconds=began-start, seconds=end-began, correct=correct))
                if score is not None:
                    scores = score(labels)
        except TrialError as exc:
            error = str(exc)
            end = time.perf_counter()
        finally:
            stop.set()
            task.result()
    elapsed = end - start
    correct = None if error else sum(row["correct"] for row in series)
    if calls > 1:
        scores = dict(calls_requested=calls, calls_completed=len(series), call_results=series,
                      items_per_call=len(expected), distinct_codex_processes=len(observed),
                      lev_version=hello.get("serverInfo", {}).get("version"))
    # A timeout can close stdout before poll() observes the killed process.
    # Only a completed, validated call has a retained-memory measurement.
    if error is None and server.poll() is None:
        time.sleep(2)
        retained = sample(root)
    else:
        retained = (None, None, 0, False)
    return dict(items=len(expected)*calls, seconds=elapsed, correct=correct, error=error, **scores,
                sampling_complete=idle[3] and retained[3] and complete,
                limit=limit,
                observed_codex_processes=peaks[2],
                idle_private_MiB=idle[0], peak_private_MiB=peaks[0],
                peak_summed_RSS_MiB=peaks[1],
                retained_private_MiB=retained[0], samples=samples,
                mean_sampling_interval_ms=elapsed * 1000 / samples)


def seconds(value):
    duration = float(value)
    if not 0 < duration <= threading.TIMEOUT_MAX:
        raise argparse.ArgumentTypeError("expected a positive duration in seconds")
    return duration


def confusion_scorer(workload):
    """Group by exact question and ordered choices, reporting only indices and counts."""
    items = json.loads(workload["frame"])["params"]["arguments"]["items"]
    groups = {}
    for i, item in enumerate(items):
        key = (item["question"], tuple(item["choices"]))
        groups.setdefault(key, []).append(i)

    def score(labels):
        results = []
        for (_, choices), indices in groups.items():
            positions = {label: i for i, label in enumerate(choices)}
            errors = Counter()
            support, predictions, hits = Counter(), Counter(), Counter()
            for i in indices:
                actual = labels[i]
                if actual not in positions:
                    raise TrialError("Invalid label for choice set")
                expected = positions[workload["expected"][i]]
                predicted = positions[actual]
                support[expected] += 1
                predictions[predicted] += 1
                if predicted == expected:
                    hits[expected] += 1
                else:
                    errors[expected, predicted] += 1
            results.append(dict(first_row=indices[0], items=len(indices),
                                correct=sum(hits.values()),
                                by_choice=[dict(index=k, expected=support[k], predicted=predictions[k],
                                                correct=hits[k])
                                           for k in sorted(support.keys() | predictions.keys())],
                                errors=[dict(expected=a, predicted=b, count=n)
                                        for (a, b), n in errors.most_common()]))
        return {"confusions": results}

    return score


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("--live", required=True, action="store_true", help="consume Codex usage")
    parser.add_argument("--calls", type=int, default=1,
                        help="repeat the dataset back to back on one server (1–100, default 1)")
    parser.add_argument("--confusions", action="store_true",
                        help="report misclassified choice pairs by index (single call only)")
    parser.add_argument("--cpus", help="Linux taskset CPU list, e.g. 0,1")
    parser.add_argument("--discovery-timeout", type=seconds, default=30,
                        help="seconds for initialization and tool discovery (default 30)")
    parser.add_argument("--call-timeout", type=seconds,
                        help="seconds for the full tool call (default scales with worker waves)")
    args = parser.parse_args()
    if not 1 <= args.calls <= 100:
        parser.error("Choose between 1 and 100 calls")
    if args.confusions and args.calls != 1:
        parser.error("--confusions requires a single call")
    raw = args.dataset.read_bytes()
    try:
        workload = plan(raw)
    except ValueError as error:
        parser.error(str(error))
    report = trial(workload, cpus=args.cpus, discovery_timeout=args.discovery_timeout,
                   call_timeout=args.call_timeout, calls=args.calls,
                   score=confusion_scorer(workload) if args.confusions else None)
    report.update(sha256=hashlib.sha256(raw).hexdigest())
    print(json.dumps(report, indent=2))
    if report["error"]:
        sys.exit(report["error"])
    if args.calls > 1 and not report["meteringComplete"]:
        sys.exit("Incomplete metering")


def summarize_series(report, calls):
    """Keep the slowest call visible even when the median hardly changes."""
    report.update(calls_requested=calls, calls_completed=report.get("calls_completed", 0),
                  sustained_items_per_second=None, warm_items_per_second=None, latency=None)
    if not report["meteringComplete"]:
        return
    durations = [row["seconds"] for row in report["call_results"]]
    worst = max(durations)
    report["latency"] = dict(median_seconds=median(durations), max_seconds=worst,
                            slowest_call=durations.index(worst) + 1, stdev_seconds=stdev(durations))
    # Include every inter-call gap, even between cold and warm calls.
    report["sustained_items_per_second"] = report["items"] / report["seconds"]
    report["warm_items_per_second"] = ((report["items"] - report["items_per_call"])
                                       / (report["seconds"] - durations[0]))


def trial(workload, *, cwd=None, env=None, cpus=None, discovery_timeout=30,
          call_timeout=None, score=None, calls=1):
    if type(calls) is not int or not 1 <= calls <= 100:
        raise ValueError("Choose between 1 and 100 calls")
    if calls != 1 and score is not None:
        raise ValueError("Group scoring requires one call")
    command = ["node", "src/lev.mjs"]
    if cpus:
        command = ["taskset", "-c", cpus, *command]
    # A forced stop bypasses Lev's normal workspace cleanup. Keep any leftover
    # worker catalogs inside a directory owned by this trial.
    with (
        tempfile.TemporaryFile() as log,
        tempfile.TemporaryDirectory(prefix="lev-measure-", ignore_cleanup_errors=True) as work,
        subprocess.Popen(
            command, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log,
            env=dict(os.environ if env is None else env, LUNA_METER="1", LUNA_SERVICE_TIER="standard", LUNA_CACHE_DIR="", LUNA_STATS="0",
                     TMPDIR=work, TEMP=work, TMP=work),
        ) as server,
    ):
        shutdown_error = None
        try:
            report = measure(server, workload, 0.25 if cpus else 0.05,
                             discovery_timeout, call_timeout, score=score, calls=calls)
        except TrialError as exc:
            # Discovery failed before the measured tools/call interval began.
            report = dict(items=len(workload["expected"])*calls, seconds=None, correct=None,
                          sampling_complete=False, error=str(exc))
        finally:
            try:
                server.stdin.close()
            except OSError:
                pass
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                stop_tree(server)
                server.wait()
                shutdown_error = "Lev shutdown timed out."
        if (shutdown_error or server.returncode) and not report["error"]:
            report.update(error=shutdown_error or "Lev exited unsuccessfully.", correct=None)
        log.seek(0)
        report.update(metering(log, workload["batches"]*calls, workload["publicMessages"],
                               failed=report["error"] is not None))
        if calls > 1:
            summarize_series(report, calls)
    return report


if __name__ == "__main__":
    main()
