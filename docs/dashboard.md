# Monitor jobs locally

Run `lev dashboard` and open the printed address. The read-only monitor binds to 127.0.0.1 on a random port and refreshes every two seconds. Keep the private URL to yourself. Stop it with Ctrl+C. No third-party resources or remote analytics are used.

Job summaries include active worker slots, lifetime throughput, reported tokens, retries, failed attempts and reused judgments. Reuse counts checkpoint hits as a share of requested judgments. Disk cache hits are not inferred from missing telemetry.

An asterisk marks incomplete totals. If a runner exits unexpectedly, its final turn may be missing. Cancelling that interrupted job preserves the warning and the last known counts. A rejected answer can still consume tokens. A failed turn with valid telemetry contributes those tokens, and a submitted turn without telemetry is flagged. Failures and cancellations before submission consume no model turns.

Each job shows its latest attempt. The table includes completed jobs retained in ~/.lev/jobs. Summaries are scoped to background pipelines. Earlier job records may lack newer metrics. The dashboard never includes workflow arguments or model text.
