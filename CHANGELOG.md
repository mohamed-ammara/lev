# Changelog

## Unreleased

- Promote weighted four-item compact integer choice IDs (`adaptive4w`) to Lev's default batch formatter and scheduler for shared two- and four-choice batches, saving tokens and improving mixed-workload throughput while preserving accuracy.
- Shard the opt-in disk result cache under `lev-v2` (256 × 256 multi-entry buckets, up to 16 entries per bucket) so large batches no longer self-evict on 16-bit prefix collisions.
- Respect `budget.max_workers` during batch planning so capped calls do not over-split batches for idle workers.
- Detect stale `running` job heartbeats (>30 s) in `lev jobs status` even if the OS recycled the dead runner's PID, while leaving `paused` jobs intact.
- Accept case-insensitive `.csv`/`.jsonl`/`.json` extensions in `lev pipeline`, precheck oversized `dedupe` rows before spending quota, stratify `batch_optimize`'s 12-example prompt sample across labels, and skip unreadable entries and `venv` directories in `lev search`.
- Trim historical release notes out of `README.md` into `CHANGELOG.md`.
- Try the optional [Banking77 and Emotion templates](docs/template.md#banking77-and-emotion-examples) to distinguish similar banking intents and classify explicit feeling words.
- Use `benchmarks/measure.py --confusions` to identify common mistakes and calculate precision and recall per label. Reports use row and choice indices so prompts and label names stay out of the output.
- Try `LUNA_MAX_WORKERS=sustained` to cap parallelism at 16 workers for repeated large calls. The default remains 10.
- Measure consecutive calls on one server with `benchmarks/measure.py --calls N`. Reports include the slowest call, median latency, sample standard deviation and warm throughput.

## 1.11.0 - 2026-12-23

- View live activity, daily throughput, token use, background jobs and benchmark comparisons in `lev dashboard`. Call tracking remains opt-in with `LUNA_STATS=1`. Use `lev benchmarks import report.json` to add a saved benchmark.
- Recover from additional Codex connection failures before submitting a turn. The existing single retry allowance and deadline still apply. Lev never replays a submitted turn.
- Balance the order of paired benchmark trials, optionally space trial starts and report throughput including setup and waits.

## 1.10.0 - 2026-12-22

- Run up to 12 filtering, deduplication, evaluation and ranking stages with `lev pipeline flow.json`. Checkpoints let you reuse completed judgments after an interruption. Ranking writes candidate rows to a private temporary file and preserves input order for ties. (#21)
- Submit a pipeline with `lev jobs submit flow.json`, then check its status, pause, resume or cancel it. Already dispatched batches can finish and consume tokens. Each relaunched attempt gets a fresh token budget. (#22)
- Run `lev dashboard` to view job progress, throughput and token usage on a read-only local page. An asterisk marks incomplete totals, including after cancellation of an interrupted job. (#23)

## 1.9.0 - 2026-12-22

- Discover themes in a sample and group up to 10,000 texts by their original indices with `batch_discover`. (#16)
- Classify up to 3,000 texts with `batch_adaptive`. Only uncertain items receive two extra judgments. A disagreement returns a null label. (#19)
- Compare the original question and up to two generated alternatives with `batch_optimize`. Lev selects a winner on validation data and evaluates only that question on the held-out test set. (#20)
- Check known input sizes and potential replies before starting workers. The three new tools bypass the local result cache and share one budget and usage record across all passes.
- Process replies between Windows worker launches, skip duplicate streamed text fragments, and start batches with larger choice sets first when all grouped batches can run concurrently. Results stay in input order.

## 1.8.0 - 2026-12-21

- Apply 2–20 named criteria to each text with `batch_evaluate`. Each criterion can have its own question and labels. (#5)
- Extract typed records with `batch_extract`. Choose string, number or boolean fields and allow nulls for missing facts. (#8)
- Repeat each judgment 2–9 times with `batch_consensus`. Results include the winning label, vote count and agreement. A tie returns a null label. (#9)
- Request verbatim evidence with `batch_verify`. Lev returns the first matching quote with UTF-16 offsets and abstains when the quote is missing or invented. (#13)
- Compare records by stable ID with `semantic_diff`. Lev identifies additions, removals and exact matches locally and sends only edited text pairs for judgment. (#15)
- Check potential reply sizes before starting workers. Extraction, verification and consensus bypass the local result cache while sharing the configured worker pool and respecting per-call budgets.

## 1.7.0 - 2026-12-21

- Classify CSV, JSONL and JSON files with `lev judge`. Add `--checkpoint DIR` to reuse completed chunks after an interruption. (#4)
- Keep matching rows in their original order with `lev filter`, or get their zero-based indices with the `batch_filter` MCP tool. (#12)
- Save a column, question and optional labels with `lev template create`. Pin a revision such as `movie@1` to reuse the same settings across files. (#14)
- Preview local excerpts with `lev search --dry-run` before sending shortlisted text and relative paths to Codex. Use the `semantic_search` MCP tool to rank passages supplied by the caller. (#17)
- Estimate batches, cache hits and token usage locally with `lev estimate`. Optional `--sample N` runs a sample through Codex and can consume quota. (#18)

## 1.6.0 - 2026-12-21

- Reuse exact results across calls and restarts with `LUNA_CACHE_DIR`. Entries expire after seven days. Keep the directory private and separate by account. (#3)
- Set `LUNA_STATS=1` to save local usage summaries. Run `lev stats today` to see totals, or use `LUNA_PROJECT` to group calls. Totals include reported usage from rejected answers. Fully cached batches count as completed work with zero tokens. (#10)
- Pass an optional `budget` to any MCP tool to cap workers, limit duration or set a soft token threshold. Token budgets serialize batches. The last turn can exceed the threshold because usage arrives after the turn. (#11)
- Keep caching and usage history off by default. The benchmark runners disable both, and interrupted measurements report incomplete sampling.

## 1.5.1 - 2026-12-21

- Let `lev doctor` and `lev setup` exit after a late cleanup warning when stderr is piped. Give a cold logging helper time to start before its one-second flush window.
- Count expanded `batch_dedupe` pair text against the queue budget before creating the pairs. Release the reservation on cancellation.
- Check each operation's largest possible reply, including structured results and escaped text, before sending work to Codex.
- Include zero-based text indices in scoring, ranking and deduplication validation errors.
- Keep warm workers when cancellation arrives while a completed reply is draining. Prefer the native Codex worker in recognized Windows npm and pnpm packages to avoid losing track of it when a launcher exits.

## 1.5.0 - 2026-12-21

- Add `batch_score` for 1–10,000 texts on a caller-defined scale of 2–100 consecutive integers. Scores follow input order. (#2)
- Add `batch_rank` for 1–10,000 texts. Lev scores every text from 1 to 100, preserves input order for ties and optionally returns only the top `k`. (#6)
- Add `batch_dedupe` for 2–100 short texts. Lev compares all pairs and returns groups of original indices, including singletons. (#7)
- All three tools share Lev's existing queue, worker limit, cancellation and usage reporting. Restart the server to discover them.

## 1.4.3 - 2026-12-21

- Keep MCP replies and shutdown responsive when clients leave stderr unread. Limit queued diagnostics and report dropped records when the pipe drains.
- Preserve reported token counts once per acknowledged turn, including failed completions and invalid answers. Mark failed usage records with `"failed": true`.
- Preserve explicit `LUNA_METER` values in the client entry generated by `lev setup`. Reject values other than `0` and `1`.
- Bound discovery and tool calls in the Python benchmark, stop stalled processes and retain only running memory statistics. Require the full `--live` flag.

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
