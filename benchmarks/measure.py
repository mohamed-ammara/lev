"""Measure a live MCP call after discovery. Requires Python 3.11+ and psutil."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import subprocess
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


def metering(log, expected):
    keys = ("input_tokens", "cached_input_tokens", "output_tokens")
    totals = dict.fromkeys(keys, 0)
    count = 0
    valid = True
    for line in log:
        if not line.startswith(b'{"input_tokens"'):
            continue
        try:
            record = json.loads(line)
        except ValueError:
            valid = False
            continue
        if (not all(type(record.get(k)) is int and 0 <= record[k] <= 2**53-1 for k in keys)
                or record["cached_input_tokens"] > record["input_tokens"]):
            valid = False
            continue
        for key in keys:
            totals[key] += record[key]
        count += 1
    complete = valid and count == expected and all(n <= 2**53-1 for n in totals.values())
    return dict(expected_batches=expected, metered_batches=count, meteringComplete=complete,
                **(totals if complete else dict.fromkeys(keys)))


def measure(server, workload, interval):
    def send(method, params, number=None, frame=None):
        if frame is None:
            message = dict(jsonrpc="2.0", method=method, params=params)
            if number is not None:
                message["id"] = number
            frame = json.dumps(message, ensure_ascii=False, separators=(",", ":"))
        server.stdin.write(frame.encode("utf8") + b"\n")
        server.stdin.flush()
        if number is not None:
            line = server.stdout.readline()
            if not line:
                raise RuntimeError("Server stopped. Check worker settings and CPU selection.")
            reply = json.loads(line)
            if reply.get("id") != number or "error" in reply or reply["result"].get("isError"):
                raise RuntimeError(f"{method} failed")
            return reply["result"]

    send("initialize", dict(protocolVersion="2025-11-25", capabilities={},
                            clientInfo=dict(name="measure", version="1")), 0)
    send("notifications/initialized", {})
    tools = send("tools/list", {}, 2)["tools"]
    description = next(t["description"] for t in tools if t["name"] == "batch_judge")
    expected = workload["expected"]
    root = psutil.Process(server.pid)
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
        start = time.perf_counter()
        try:
            result = send("tools/call", None, 1, workload["frame"])
            elapsed = time.perf_counter() - start
        finally:
            stop.set()
            task.result()
    labels = result["structuredContent"]["labels"]
    correct = sum(label == target for label, target in zip(labels, expected, strict=True))
    time.sleep(2)
    retained = sample(root)
    return dict(items=len(expected), seconds=elapsed, correct=correct,
                sampling_complete=idle[3] and retained[3] and all(s[3] for s in samples),
                limit=int(description.split("Worker limit: ")[-1].rstrip(".")),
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
        try:
            report = measure(server, workload, 0.25 if args.cpus else 0.05)
        finally:
            server.stdin.close()
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
                raise
        log.seek(0)
        report.update(metering(log, workload["batches"]))
    report.update(sha256=hashlib.sha256(raw).hexdigest())
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
