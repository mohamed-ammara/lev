# Changelog

## 1.4.2 - 2026-12-21

- Enable token usage and batch failure reporting on stderr by default. Set `LUNA_METER=0` to disable both.

## 1.4.1 - 2026-12-19

- Allow one replacement worker per call for a transient initialization or thread startup failure, within the original batch deadline. Lev never retries a submitted turn.
- Distinguish reported Codex rate limits, usage limits, service overload and connection failures. Include sanitized batch and worker diagnostics in optional metering.
- Preserve failed trials in the Python benchmark's JSON output with a nonzero exit status, elapsed call time and null accuracy and token totals.
- Document a separate Windows reproduction of the v1.4.0 public benchmark, including the failed trial.

## 1.4.0 - 2026-12-19

- Group matching questions and ordered choices when the existing batch count and size limits allow it. Restore labels to their original positions before returning results.
- Send the question and choices once per homogeneous batch. Single items and mixed batches keep the v1.3.0 format.
- Keep the existing MCP interface, 10-worker default and 500-item batch limit. Grouping can change which texts share context, so label predictions may change.

## 1.3.0 - 2026-12-19

- Reduce Codex prompt overhead by omitting environment and permission messages and disabling two unused tool features.
- Warn about global Codex instruction files during setup and diagnostics. Set `LUNA_REQUIRE_CLEAN_PROFILE=1` to reject profiles with those files before worker discovery and recheck before each batch.
- Treat an empty `CODEX_HOME` as unset and resolve POSIX paths containing `..` through the filesystem so Lev checks the same profile it passes to Codex.

## 1.2.2 - 2026-12-18

- Contain worker pipe failures, bound shutdown waits and let cancellation interrupt worker replacement.
- Check Codex provider, sandbox, approval policy and thread identity before sending data. Match replies to the acknowledged turn and reject ambiguous or malformed answers.
- Reject unknown profile settings and oversized encoded items before queueing. Distinguish login failures from unrelated request IDs.
- Resolve Codex from absolute PATH entries, filter diagnostic subprocess environments and handle temporary directories with unusual paths.
- Keep malformed dataset fragments and invalid usage fields out of diagnostics. Share workload validation between the Node and Python benchmark tools and suppress incomplete token totals.

## 1.2.1 - 2026-12-18

- Report the failing field and zero-based item or choice index without exposing submitted data.
- Add `lev --version` and `lev -v`. Omit empty environment settings from setup output.
- Detect common Windows pnpm Codex installations without running shell scripts. Repeat discovery when an upgrade removes the cached entry point.
- Scale worker timeouts gradually with batch size and encoded input bytes, from 90 seconds to five minutes.
- Support running `node test/check-release.mjs` directly when npm is bundled with Node.js.

## 1.2.0 - 2026-12-17

- On Windows, Lev can use the CLI bundled with Codex Desktop when no standalone CLI is available on PATH.
- Select the newest healthy Store-signed Codex package, cancel pending lookups promptly and rediscover the CLI if an update removes it.
- Improve setup and sign-in instructions for Desktop, standalone CLI and custom Codex profiles.
- Add regression tests for package selection, cancellation, recovery and diagnostic privacy.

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
