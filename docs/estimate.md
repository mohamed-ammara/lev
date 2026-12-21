# Preflight estimation

`lev estimate movies.csv --template movie@1` scans locally. It estimates worker demand, batch count and potential existing disk cache hits, assuming the Lev v1 cache layout when LUNA_CACHE_DIR is configured. It divides serialized prompt and schema bytes by 3.5 and allows eight output tokens per item. This heuristic can be inaccurate across languages and schemas. It does not measure account quota.

Add `--sample 50` to send a random reservoir sample of up to 500 uncached texts to Codex. This consumes usage and may populate an enabled cache. Counts and timing scale linearly from that sample, including startup. Without sampling, duration is null. Actual batching, concurrency, profile overhead, checkpoint reuse and retries can change costs.
