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
    for proc in [root, *root.children(recursive=True)]:
        try:
            info = proc.memory_full_info()
            workers += proc.name().lower() in ("codex", "codex.exe")
            rss += info.rss
            private += info.uss
        except psutil.NoSuchProcess:
            continue
    return private / 2**20, rss / 2**20, workers


def measure(server, rows, interval):
    def send(method, params, number=None):
        message = dict(jsonrpc="2.0", method=method, params=params)
        if number is not None:
            message["id"] = number
        server.stdin.write(json.dumps(message) + "\n")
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
    tools = send("tools/list", {}, 1)["tools"]
    description = next(t["description"] for t in tools if t["name"] == "batch_judge")
    items = [{k: v for k, v in row.items() if k != "expected"} for row in rows]
    root = psutil.Process(server.pid)
    time.sleep(2)
    idle = sample(root)[0]
    samples = []
    stop = threading.Event()

    def monitor():
        while not stop.is_set():
            samples.append(sample(root))
            stop.wait(interval)

    with ThreadPoolExecutor(max_workers=1) as pool:
        task = pool.submit(monitor)
        start = time.perf_counter()
        try:
            result = send("tools/call", dict(name="batch_judge", arguments=dict(items=items)), 2)
            elapsed = time.perf_counter() - start
        finally:
            stop.set()
            task.result()
    labels = result["structuredContent"]["labels"]
    correct = sum(label == row["expected"] for label, row in zip(labels, rows, strict=True))
    time.sleep(2)
    return dict(items=len(rows), seconds=elapsed, correct=correct,
                limit=int(description.split("Worker limit: ")[-1].rstrip(".")),
                observed_codex_processes=max(s[2] for s in samples),
                idle_private_MiB=idle, peak_private_MiB=max(s[0] for s in samples),
                peak_summed_RSS_MiB=max(s[1] for s in samples),
                retained_private_MiB=sample(root)[0], samples=len(samples),
                mean_sampling_interval_ms=elapsed * 1000 / len(samples))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("--live", required=True, action="store_true", help="consume Codex usage")
    parser.add_argument("--cpus", help="Linux taskset CPU list, e.g. 0,1")
    args = parser.parse_args()
    raw = args.dataset.read_bytes()
    rows = json.loads(raw)
    if not isinstance(rows, list) or not 1 <= len(rows) <= 10000 or any(
        not isinstance(row, dict) or "expected" not in row for row in rows
    ):
        parser.error("Supply 1–10,000 labeled rows")
    command = ["node", "src/lev.mjs"]
    if args.cpus:
        command = ["taskset", "-c", args.cpus, *command]
    with tempfile.TemporaryFile() as log, subprocess.Popen(
        command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log,
        env=dict(os.environ, LUNA_METER="1", LUNA_SERVICE_TIER="standard"),
        text=True, encoding="utf8",
    ) as server:
        try:
            report = measure(server, rows, 0.25 if args.cpus else 0.05)
        finally:
            server.stdin.close()
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
                raise
        log.seek(0)
        usage = [json.loads(line) for line in log if line.startswith(b'{"input_tokens"')]
    report.update(sha256=hashlib.sha256(raw).hexdigest(), metered_batches=len(usage))
    for key in ("input_tokens", "cached_input_tokens", "output_tokens"):
        report[key] = sum(u[key] for u in usage) if usage and all(
            isinstance(u.get(key), int) for u in usage
        ) else None
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
