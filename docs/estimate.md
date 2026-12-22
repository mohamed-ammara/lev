# Preflight estimation

`lev estimate movies.csv --template movie@1` scans locally. It estimates worker demand, batch count and potential existing disk cache hits, assuming the Lev v1 cache layout when LUNA_CACHE_DIR is configured. It divides serialized prompt and schema bytes by 3.5 and allows eight output tokens per item. This heuristic can be inaccurate across languages and schemas. It does not measure account quota.

The scan uses the file runner's 500-row and 4 MiB thresholds, including unselected fields. It plans batches before looking up cached results. Only groups with misses count toward `batches`. The scan reads existing cache slots without creating them. Cache changes during a run, checkpoint reuse and retries can change the actual totals.

Add `--sample 50` to send a random reservoir sample of up to 500 uncached texts to Codex. This consumes usage and may populate an enabled cache. `sample_rows` counts the selected items. When sampling runs, `sample_live_rows` counts the items actually sent after cache hits and duplicate removal within each group. Lev scales token usage and elapsed time, including startup, using that live count.

If any turn lacks usage, `sample_tokens` and `sample_live_rows` are null. Without a fully metered live sample, Lev keeps the local token estimate and leaves `estimated_seconds` null.
