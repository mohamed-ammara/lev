# Changelog

## 1.1.0 - 2026-12-17

- Configure 1–50 Codex workers with `LUNA_MAX_WORKERS` or use a preset. The default remains 10.
- Show the limit in doctor and MCP tool discovery. Keep invalid settings out of diagnostics and allow help without configuration.
- Report the worker limit and scheduled concurrency in benchmarks. Pin historical scheduler comparisons to ten workers.
- Document installation size, memory retention, concurrency trials, CPU affinity and Jev batching limits.

## 1.0.0 - 2026-12-17

- Respect output backpressure, release cancelled queue entries immediately and reject malformed Unicode.
- Improve Codex error messages and enforce complete benchmark metering.

- Capture profiles on admission, limit queued work and redact Codex diagnostics.
- Schedule workers after size splitting and bound cancellation and cleanup delays.

- Classify individual items and ordered batches through Codex with Luna Low.
- Select a local profile with setup and verify it with doctor.
- Answer MCP control requests during inference, report progress, cancel calls and return structured labels.
- Share catalog discovery, snapshot account settings for each call and limit batch size by encoded input and choice sets.
- Apply one general classification prompt to all questions.
- Include offline runtime tests, a benchmark runner and reproducible public sample preparation.
