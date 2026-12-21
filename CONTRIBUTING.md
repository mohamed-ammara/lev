# Contributing to Lev

Use Node.js 22 or newer. There are no package dependencies to install. Run `npm test` and `npm run check:release` from the Git checkout before opening a pull request. The tests use fake workers and a simulated Codex app-server and do not need credentials.

If PowerShell blocks `npm.ps1`, use `npm.cmd test` and `npm.cmd run check:release`. For the optional Python measurement tests, install Python 3.11+ and psutil and run `python -B -m unittest discover -s test -p "test_*.py"` from the checkout.

## Project layout

- `src/cli.mjs` handles setup, diagnostics and the `lev` command.
- `src/commands.mjs` discovers and dispatches CLI commands in `src/command-*.mjs`.
- `src/file-rows.mjs` parses input and groups rows into chunks. `src/file-judge.mjs` handles checkpoints and output for classification and filtering.
- `src/config.mjs` discovers profiles, resolves preferences and locates Codex.
- `src/lev.mjs` handles stdio messages, queued judgments and cancellation.
- `src/tools.mjs` defines the tool schemas and shared input checks.
- `src/operations.mjs` discovers batch operations. Each plan must supply `replyBound` with a maximum array length (`count`) and a representative `largest` entry that bounds both JSON encodings. For distinct known IDs, supply `entries` with one worst-case result per ID. Include expanded payloads in `expandedBytes` and defer large pair expansions until admission.
- `src/limits.mjs` bounds incoming frames and estimates reply sizes.
- `src/version.mjs` loads the version from the package manifest.
- `src/engine.mjs` starts and closes Codex workers.
- `src/meter.mjs` handles diagnostics and isolates slow stderr pipes from MCP replies.
- `src/result-cache.mjs` reuses exact results from an optional local cache.
- `src/stats.mjs` records usage summaries and reads them for `lev stats`.
- `src/budget.mjs` validates per-call limits and enforces them across worker batches.
- `src/batch-format.mjs` builds output schemas and validates labels.
- `src/work-queue.mjs` plans batches and preserves result order.
- `test/` covers the protocol, schema, scheduler and worker failure handling.
- `benchmarks/` contains an optional live evaluation runner.

Keep changes focused and include a regression test for behavioral fixes. For performance claims, record the workload, model, tier, concurrency, and number of trials. Report errors alongside successful timings.

Use synthetic examples in bug reports. Remove account details, credentials, absolute home paths, and private inputs from logs. Keep datasets and raw results under the ignored `local/` directory.
