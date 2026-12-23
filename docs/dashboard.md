# Lev dashboard

Run `lev dashboard` and open the printed address. The read-only monitor binds to 127.0.0.1 on a random port and refreshes every two seconds. Keep the private URL to yourself. Stop it with Ctrl+C. No third-party resources or remote analytics are used.

**Overview** shows running jobs, tracked calls, today's reported tokens and the latest imported benchmark. Jobs and reports work with usage tracking turned off. A dash in the token card means there are no completed records for today or history is unavailable. A measured zero is possible for cached work.

## Track live calls and usage

Tracking is off by default. Enable it where you run judgments or submit jobs. You can keep the dashboard running in another terminal.

In PowerShell, use

```powershell
$env:LUNA_STATS = '1'
```

In a POSIX shell, use `export LUNA_STATS=1`. For MCP, set `"LUNA_STATS": "1"` in the Lev server's `env` and restart that server. Setting the variable only in the dashboard process has no effect on other processes.

The **Usage** view filters by source and shows today, the last seven days or the last 30 days. Choose completed items, calls, tokens or items per second for the daily chart. The tier table groups GPT-6 Luna Low calls by the requested service tier. Older records without source information appear under Legacy.

- A record covers one scheduler call. A file command or pipeline can make several calls. A call can include multiple batches or passes. Throughput divides completed judgments by summed call time, so overlapping calls each contribute their own duration.
- Input includes cached tokens. Reported totals add input and output once. An asterisk flags missing usage or a failed call. Project names stay out of the dashboard.
- Calls in progress update a temporary file in `~/.lev/active` once a second. Short calls may finish between refreshes. Lev removes the file on completion and ignores snapshots older than eight seconds. A crash may leave a stale file and no history entry.
- Completed records use the local start date. The recent table filters the newest 100 records within the last 30 days. Daily totals cover the entire selected period. For older history or project totals, use `lev stats all` or `lev stats YYYY-MM-DD`. See [local usage history](../README.md#local-usage-history) for retention details.

## Monitor background jobs

The **Jobs** view shows the latest attempt of each job retained in `~/.lev/jobs`. Filter by state to find running, interrupted or failed jobs. Summaries include active worker slots, lifetime throughput, reported tokens, retries, failed attempts and reused judgments. Reuse counts checkpoint hits as a share of requested judgments. Disk cache hits are not inferred from missing telemetry.

An asterisk marks incomplete totals. If a runner exits unexpectedly, its final turn may be missing. Cancelling that interrupted job preserves the warning and the last known counts. A rejected answer can still consume tokens. A failed turn with valid telemetry contributes those tokens, and a submitted turn without telemetry is flagged. Failures and cancellations before submission consume no model turns.

When tracking is enabled, a job's scheduler calls also appear in Usage. The dashboard keeps job totals separate so these calls count only once in usage totals. Earlier job records may lack newer metrics. The dashboard excludes workflow arguments and model text.

## Compare benchmarks

Import a completed JSON report from `benchmarks/run.mjs`, `benchmarks/measure.py` or `benchmarks/compare.py`. For a remote test, copy its report to the machine running the dashboard first. Imports run locally and consume no model calls.

```sh
lev benchmarks import report.json --source colab
```

The source defaults to `local`. Other choices are `colab`, `windows`, `wsl`, `linux` and `macos`. Lev also accepts a Colab wrapper with a `report` object and optional `meta.started_utc`. Otherwise the date comes from the file's modification time.

The **Benchmarks** view lists the latest 100 imported reports. Filter by environment and select a run date to inspect a comparison. Paired history rows show candidate figures. Accuracy covers all judgments for each build. Throughput uses items per call divided by median call duration. When supplied, the combined rate including setup and pauses appears separately. Verdicts come from the report. The worker limit is the configured maximum.

Only complete, metered JSON reports up to 16 MiB and 512 trials are accepted. Lev stores measurements, fixed labels, a timestamp and an optional short dataset fingerprint in `~/.lev/benchmarks`. Identical trial measurements are imported once. Raw inputs, questions, answers, file paths and traces stay out of these summaries. Benchmark runners disable usage history and imported results stay separate from tracked calls.
