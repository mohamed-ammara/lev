"""Measure a live MCP call after discovery. Requires Python 3.11+ and psutil."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time

import psutil


def sample(root):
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
            workers += proc.name().lower() in ("codex", "codex.exe")
            rss += info.rss
            private += info.uss
        except psutil.NoSuchProcess:
            continue
        except psutil.AccessDenied:
            complete = False
    return private / 2**20, rss / 2**20, workers, complete


def plan(raw):
    # Node validates both labels and byte budgets, then prepares the wire frame.
    result = subprocess.run(["node", "benchmarks/run.mjs", "-", "--plan"],
                            input=raw, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        raise ValueError("Invalid dataset or worker limit. Run the offline Node benchmark for details.")
    return json.loads(result.stdout)


def metering(log, expected, public_messages=(), failed=False):
    keys = ("input_tokens", "cached_input_tokens", "output_tokens")
    totals = dict.fromkeys(keys, 0)
    count = 0
    valid = True
    failures = []
    for line in log:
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
        if (not all(type(record.get(k)) is int and 0 <= record[k] <= 2**53-1 for k in keys)
                or record["cached_input_tokens"] > record["input_tokens"]):
            valid = False
            continue
        for key in keys:
            totals[key] += record[key]
        count += 1
    complete = not failed and valid and count == expected and all(n <= 2**53-1 for n in totals.values())
    return dict(expected_batches=expected, metered_batches=count, meteringComplete=complete,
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


def measure(server, workload, interval):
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

    send("initialize", dict(protocolVersion="2025-11-25", capabilities={},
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
    try:
        root = psutil.Process(server.pid)
    except psutil.NoSuchProcess:
        raise TrialError("Lev stopped before measurement") from None
    time.sleep(2)
    idle = sample(root)
    samples = []
    stop = threading.Event()

    def monitor():
        while True:
            samples.append(sample(root))
            if stop.wait(interval):
                break

    with ThreadPoolExecutor(max_workers=1) as pool:
        task = pool.submit(monitor)
        error = None
        start = time.perf_counter()
        try:
            result = send("tools/call", None, 1, workload["frame"])
        except TrialError as exc:
            error = str(exc)
        finally:
            elapsed = time.perf_counter() - start
            stop.set()
            task.result()
    correct = None
    if not error:
        content = result.get("structuredContent")
        labels = content.get("labels") if isinstance(content, dict) else None
        if (not isinstance(labels, list) or len(labels) != len(expected)
                or not all(isinstance(label, str) for label in labels)):
            error = "tools/call: invalid label list"
        else:
            correct = sum(label == target for label, target in zip(labels, expected, strict=True))
    time.sleep(2)
    retained = sample(root)
    return dict(items=len(expected), seconds=elapsed, correct=correct, error=error,
                sampling_complete=idle[3] and retained[3] and all(s[3] for s in samples),
                limit=limit,
                observed_codex_processes=max(s[2] for s in samples),
                idle_private_MiB=idle[0], peak_private_MiB=max(s[0] for s in samples),
                peak_summed_RSS_MiB=max(s[1] for s in samples),
                retained_private_MiB=retained[0], samples=len(samples),
                mean_sampling_interval_ms=elapsed * 1000 / len(samples))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("--live", required=True, action="store_true", help="consume Codex usage")
    parser.add_argument("--cpus", help="Linux taskset CPU list, e.g. 0,1")
    args = parser.parse_args()
    raw = args.dataset.read_bytes()
    try:
        workload = plan(raw)
    except ValueError as error:
        parser.error(str(error))
    command = ["node", "src/lev.mjs"]
    if args.cpus:
        command = ["taskset", "-c", args.cpus, *command]
    with tempfile.TemporaryFile() as log, subprocess.Popen(
        command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log,
        env=dict(os.environ, LUNA_METER="1", LUNA_SERVICE_TIER="standard"),
    ) as server:
        shutdown_error = None
        try:
            report = measure(server, workload, 0.25 if args.cpus else 0.05)
        except TrialError as exc:
            # Discovery failed before the measured tools/call interval began.
            report = dict(items=len(workload["expected"]), seconds=None, correct=None,
                          sampling_complete=False, error=str(exc))
        finally:
            try:
                server.stdin.close()
            except BrokenPipeError:
                pass
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()
                shutdown_error = "Lev shutdown timed out."
        if (shutdown_error or server.returncode) and not report["error"]:
            report.update(error=shutdown_error or "Lev exited unsuccessfully.", correct=None)
        log.seek(0)
        report.update(metering(log, workload["batches"], workload["publicMessages"],
                               failed=report["error"] is not None))
    report.update(sha256=hashlib.sha256(raw).hexdigest())
    print(json.dumps(report, indent=2))
    if report["error"]:
        sys.exit(report["error"])


if __name__ == "__main__":
    main()
