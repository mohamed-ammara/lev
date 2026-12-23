<p align="center"><img src="assets/icon.svg" width="88" height="88" alt=""></p>

# Lev

Lev is a local [Model Context Protocol](https://modelcontextprotocol.io/) server that uses GPT-6 Luna through the Codex CLI to classify, filter, search, score, rank and deduplicate texts. You can also evaluate several criteria at once, extract typed records, compare repeated judgments, request supporting quotes and check whether edits change meaning.

Use it to route support tickets, filter documents, or check whether a request includes a deadline. Lev runs over stdio, has no runtime npm dependencies, and uses your existing ChatGPT login in Codex.

## Install with your AI assistant

Copy this into Codex, Claude Code, Cursor, or another assistant that can run commands on your computer.

```text
Install Lev from https://github.com/mohamed-ammara/lev in this app.
Follow the repository's INSTALL.md using my usual Codex login.
On Windows, check for Codex Desktop before installing a separate CLI.
Verify the installed tools and tell me if I need to restart.
```

**Don't have Codex installed?** Your AI assistant can help install and configure it for you. Lev works with Claude Code, Cursor and other MCP clients, but uses only GPT-6 Luna Low through Codex for inference. You'll need a ChatGPT account with Luna access. No separate API key is needed.

On Windows, Lev can use the CLI bundled with [Codex Desktop](https://developers.openai.com/codex/app/windows/) (the `OpenAI.Codex` package, shown as ChatGPT in Start). If you need to sign in, do it in Codex. Never paste passwords or tokens into chat.

[See what the assistant will do](INSTALL.md) · [Set it up yourself](#manual-setup)

## What's new in v1.11.0

- Run `lev dashboard` to see active calls, daily throughput, token use and background jobs. Set `LUNA_STATS=1` in each CLI or MCP process you want to track. [Dashboard setup and privacy](docs/dashboard.md)
- Import a completed benchmark with `lev benchmarks import report.json --source colab`. Compare accuracy, speed and tokens per item on the Benchmarks tab.
- Lev can now retry more connection failures before a turn is submitted. The retry shares the original deadline. Submitted turns are never replayed.
- [Paired benchmarks](benchmarks/README.md#paired-regression-checks) balance trial order and report wall-clock throughput including setup and waits. Trial spacing affects only the benchmark runner.

## File pipelines and background jobs in v1.10.0

Three new CLI commands let you run and monitor file workflows. The [15 MCP tools](#tools) are unchanged.

- Run `lev pipeline flow.json` to filter, deduplicate, evaluate and rank rows. Start with the [example workflow](docs/pipeline.md) and enable checkpoints to reuse completed judgments.
- Run `lev jobs submit flow.json` to process the same file in the background. Use the returned ID to [check progress, pause, resume or cancel](docs/jobs.md). Batches already running can still consume tokens.
- Run `lev dashboard` and open the private URL it prints to monitor job progress and token usage.

## Discovery, adaptive classification and prompt optimization in v1.9.0

Restart Lev and refresh your client's tool list to see all 15 tools. Three new tools help you build and refine a classification task.

- Use [`batch_discover`](docs/discover.md) to find themes in a sample and group the full collection by theme. Save the names as fixed choices if you need comparable results across runs.
- Use [`batch_adaptive`](docs/adaptive.md) to give uncertain items two extra reviews. If the reviews disagree, Lev returns a null label so you can check the item yourself.
- Use [`batch_optimize`](docs/optimize.md) to compare your question with generated alternatives on labeled examples. Only the validation winner runs on the held-out test set.

These tools can use several model turns. All passes share one [call budget](#per-call-budgets) and bypass the local result cache.

## Evaluation, extraction and verification in v1.8.0

- Use [`batch_evaluate`](docs/evaluate.md) to check several criteria at once, or [`batch_extract`](docs/extract.md) to turn text into typed records.
- Use [`batch_verify`](docs/verify.md) to locate a supporting quote in the source. Use [`batch_consensus`](docs/consensus.md) to see how often repeated judgments agree. Each vote consumes a separate model turn per batch.
- Use [`semantic_diff`](docs/diff.md) to compare two versions of a collection. Lev matches records by ID and sends only edited text pairs to the model.

## File processing and search in v1.7.0

- [Classify a file](#classify-a-file-from-the-cli) with `lev judge` or [keep only matching rows](docs/filter.md) with `lev filter`. Both commands support checkpoints for long runs.
- Save a [versioned template](docs/template.md) and [estimate usage](docs/estimate.md) before processing a file. Estimates run locally unless you add `--sample`.
- [Search a project](docs/search.md) with `lev search`. Use `--dry-run` to review the excerpts and relative paths before sharing them with Codex.

Restart Lev and refresh your client's tool list to see `batch_filter` and `semantic_search`. Both tools work on text you supply. Only the CLI reads input files.

## Caching, usage history and budgets in v1.6.0

- Set `LUNA_CACHE_DIR` to a private local directory to [reuse exact results](#result-caching) for up to seven days.
- Set `LUNA_STATS=1` to [save usage summaries](#local-usage-history). Run `lev stats today` to see completed items, failures and token counts.
- Add `"budget":{"max_workers":2,"max_duration_seconds":120}` to any tool's arguments to [limit one call](#per-call-budgets). You can also set a soft token threshold with `max_tokens`.

All three features are optional. Restart Lev and refresh your client's tool list to see the new argument. Existing calls need no changes.

## Batch validation and CLI fixes in v1.5.1

`lev doctor` and `lev setup` now exit after reporting a temporary workspace cleanup failure, even when an assistant captures stderr. The three new batch tools identify invalid texts by index. Large deduplication calls can return a queue-full error sooner because Lev reserves space for every comparison.

## Batch tools in v1.5.0

Three new [batch tools](#tools) let you score tickets by urgency, rank search results by relevance or group reports of the same issue. Restart Lev and refresh your client's tool list. Existing `judge` and `batch_judge` calls need no changes.

## Usage reporting in v1.4.3

Lev keeps answering MCP calls even when a client stops reading stderr. Token usage and sanitized batch failures remain enabled by default. If Codex reports usage for a turn that fails or returns an invalid answer, Lev marks that usage record with `"failed": true`. A separate `batch_failure` describes the failure.

To keep a complete log, continuously read stderr or redirect it to a file. For pipes, Lev starts one extra Node process on the first report. If the reader falls behind, Lev bounds the queue and reports the number of discarded records in `meter_dropped` when writing resumes. At shutdown Lev allows up to five seconds for a helper still starting, then one second to finish writing. Unwritten records can be lost.

To disable both reports, set `LUNA_METER=0` in the server environment and restart Lev. Running `lev setup` with that setting now includes it in the generated client entry.

## Worker recovery in v1.4.1

Lev can replace one worker per call if it fails during startup, before sending the classification text. It never resubmits a turn. When Codex supplies the details, Lev distinguishes rate limits, usage limits, service overload and connection problems. The [measurement script](benchmarks/README.md#diagnosing-failed-trials) now records failed trials and identifies affected batches.

## Task grouping in v1.4.0

When you ask the same question about many texts, Lev can send the question and choices once per worker batch. Use the same question wording and choice order for the same task. You can still interleave different tasks in one `batch_judge` call. Each text gets its own label, and Lev returns labels in your original order. No configuration changes are required.

In our [Colab comparison](#colab-results), Lev used **41.5% fewer total tokens** on a balanced public sample and **32.8% fewer** on an uneven sample. Unique questions used the same number of tokens as before. Grouping changes which texts share context, so check accuracy and latency on your own data.

## Changes in v1.3.0

Lev asks Codex to leave out environment and permission messages and disables two unused tool features. In our [v1.3.0 Colab comparison](#earlier-v130-comparison), these settings saved about **420 input tokens per worker batch**. The savings per item were largest in smaller batches.

`lev doctor` and `lev setup` now warn about global Codex instructions that can change labels or add tokens. If you want Lev to stop before using a profile with those files, set `LUNA_REQUIRE_CLEAN_PROFILE=1` in your MCP server's environment. Existing configurations keep working without this setting.

## Classify a file from the CLI

```sh
lev judge movies.csv --column overview --question "Is the premise unusual?" --choices yes,no --output results.csv --checkpoint ./movie-progress
```

Use UTF-8 CSV with a header, JSONL objects or a JSON array of objects. Match the output extension to the input. The selected column must contain strings. Only that field goes to Codex with your question and choices. The output preserves row order and adds a `label` field. Choose an unused output name on a filesystem supporting hard links. Existing outputs and existing label columns are rejected. Choices default to yes and no. Custom labels are comma-separated.

CSV and JSONL flush after 500 rows or 4 MiB of serialized row data, whichever comes first. Each record is limited to 1,048,576 UTF-16 units. JSON arrays load in memory and are capped at 33,554,432 units. Lev rejects non-finite JSON numbers, including in nested fields. Encode large numeric IDs as strings to preserve precision. Progress and usage go to stderr. The final row count goes to stdout. A late parse error can occur after earlier rows used Codex.

Optional `--checkpoint DIR` saves completed chunks in a private directory as digest-named files of label indices. Rerun the command to resume. Lev reuses matching ordered texts, question, choices, version, model, tier and profile. Use a fresh directory after changing accounts or instructions. Delete checkpoint files when finished. Lev checks both output and checkpoint directories for hard-link support before inference so it can publish complete files without replacing existing ones. Choose a different directory on filesystems such as exFAT. An abrupt termination may leave an unpublished temporary file alongside the output. File processing is available only through the CLI.

See [semantic file filtering](docs/filter.md) to retain only matching rows. Run `lev --help` to list installed local commands.

Save a column, question and choices as a [versioned template](docs/template.md). Use `lev template run movie@1 movies.csv labels.csv` to reuse a specific revision.

Run `lev estimate movies.csv --template movie@1` for a [local estimate](docs/estimate.md) of batches, cache hits and tokens. Adding `--sample N` sends a sample to Codex and can consume quota.

## File pipelines and background jobs

Combine filtering, evaluation, deduplication and ranking in a [workflow file](docs/pipeline.md). Run it directly with `lev pipeline flow.json` or submit a [background job](docs/jobs.md) with `lev jobs submit flow.json`. Use `lev jobs status ID` to check progress, or run `lev dashboard` for a [read-only local monitor](docs/dashboard.md). Keep the dashboard URL and job directory private.

## Choosing a worker limit

Lev runs up to **10 Codex workers by default**. For larger batches, set `LUNA_MAX_WORKERS` in your MCP server's `env` and restart the server. Use an integer from `1` to `50` or a preset below. To try back-to-back calls with 16 workers on Standard service, merge these values into your existing environment.

```json
{
  "LUNA_SERVICE_TIER": "standard",
  "LUNA_MAX_WORKERS": "16"
}
```

| Preset | Limit | When to try it |
| --- | ---: | --- |
| `standard` | 10 | Start here, especially for long choice lists. |
| `sustained` | 16 | Try this for repeated large calls when the slowest calls matter. |
| `fast` | 20 | Try more parallelism with a moderate memory increase. |
| `turbo` | 30 | Try this for isolated large calls. Consecutive calls can have longer waits. |
| `maximum` | 50 | Experiment with high throughput on large batches of short items. |

The limit applies per Lev server. Workers start on demand. A higher limit can increase memory use, repeat more prompt tokens and hit service limits sooner. It does not enable Priority service. Workers stay open for reuse until stopped. Restart the server to release idle workers. Invalid settings stop startup. Run `npm run doctor` with the same environment to check the limit.

In a [six-call Colab comparison](benchmarks/README.md#back-to-back-worker-limits), 16 workers reduced worst-case latency and token use relative to 30, while 20 workers gave the highest throughput. Fewer workers can mean larger batches and longer median calls. The `sustained` preset is a fixed cap and adds no pacing delay. Spikes still occurred over ten calls. On v1.11.0, use the numeric value `16`.

In an [independent Windows test](benchmarks/README.md#windows-reproduction-at-30-workers) of v1.4.0, four of five calls completed at 30 workers. One failed for an unknown reason. Start with the default of 10 and measure your workload before raising it.

### Colab results

We compared v1.3.0 with the v1.4.0 release candidate using GPT-6 Luna Low on Standard. Each row shows v1.3.0 → v1.4.0-rc.1 over three trials per version. Tokens are mean input plus output per call, time is the median, and accuracy covers all three trials.

| Workload | Workers | Total tokens | Time | Accuracy |
| --- | ---: | ---: | ---: | ---: |
| 1,000 balanced public examples | 30 | 90,380 → 52,902 | 9.43 → 8.59 s | 77.63% → 79.87% |
| 1,000 uneven public examples | 30 | 87,754 → 59,004 | 8.84 → 19.99 s | 79.37% → 79.60% |
| 1,000 unique questions | 30 | 58,240 → 58,240 | 7.66 → 16.20 s | 99.80% → 99.83% |
| 10,000 repeated items | 10 | 457,487 → 263,183 | 105.50 → 80.70 s | 98.48% → 98.34% |
| 10,000 repeated items | 50 | 461,471 → 266,581 | 25.99 → 27.96 s | 99.73% → 100% |

The uneven sample took longer in all three rounds. Accuracy rose overall but fell on AG News and Emotion. Timing also varied for unique questions even though both versions sent identical prompts and schemas.

In a separate five-round test at 10 workers, the **500-item limit** gave the lowest median time among the four limits tested. The candidate used 42.5% fewer total tokens than v1.3.0, but more uncached input tokens. The workload repeated 100 synthetic items 100 times. These measurements cannot predict subscription quota savings. See the [batch-size study and trial details](benchmarks/README.md#v140-task-grouping).

### Earlier v1.3.0 comparison

We compared the v1.3.0 Codex settings with the previous settings using GPT-6 Luna Low on Standard. Each row shows the previous result followed by the new one. Times are medians, input tokens are means per call, and accuracy covers all trials.

| Workload | Workers | Trials per setting | Input tokens | Time | Accuracy |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1,000 public examples | 30 | 5 | 97,133 → 84,421 | 9.46 → 10.00 s | 78.78% → 78.92% |
| 10,000 repeated items | 10 | 3 | 411,562 → 403,020 | 104.80 → 105.93 s | 99.92% → 99.58% |
| 10,000 repeated items | 50 | 3 | 430,121 → 409,050 | 32.37 → 25.96 s | 100% → 99.96% |

Input tokens fell by **13.1%** on the public sample and **2.1–4.9%** on the repeated items. Timing varied. At 50 workers the first version run in each pair always finished sooner. These results do not establish a consistent speedup or accuracy improvement. See [how we compared the settings and versions](benchmarks/README.md#v130-codex-settings).

### Earlier worker scaling tests

The following measurements predate v1.3.0 and used different builds and runtime versions.

With **50 workers**, Lev classified **10,000 short items in 24.40 seconds** at the median (410 items/s). We repeated 100 synthetic items in order and rotated the worker limits over three trials each. These scores measure consistency on repeated examples.

| Workers | Median time | Time range | Correct across 30,000 | Mean peak private RAM |
| ---: | ---: | ---: | ---: | ---: |
| 30 | 39.48 s | 38.97–46.76 s | 29,983 | 948 MiB |
| 40 | 30.78 s | 29.02–37.90 s | 29,742 | 1,210 MiB |
| 50 | 24.40 s | 22.78–33.80 s | 29,990 | 1,494 MiB |

The 50 workers all received the same 200-item batch. At 40 workers there were two distinct batches, and at 30 there were 30. Cached input ranged from 21–30%, 30–31% and 8–12% respectively. Batch composition, cache reuse and service load can all affect timing. Expect different results with unique inputs. A separate single run at 20 workers (`fast`) took 53.28 s.

On **1,000 public examples** with label names, 30 workers took 45% less time and used 34% more tokens than 10. At 40 workers, time rose 5% and tokens rose 51% relative to 10. Each setting ran once, in ascending order. These runs cannot establish a repeatable speedup or isolate the effect of concurrency on accuracy.

| Workers | Time | Correct | Input + output tokens | Peak private RAM |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 14.81 s | 794 | 77,186 | 312 MiB |
| 30 | 8.20 s | 790 | 103,415 | 746 MiB |
| 40 | 15.57 s | 779 | 116,525 | 1,036 MiB |

In a separate CPU affinity test, 50 workers took 32.06 s with one logical CPU and 22.75 s with eight. Lev leaves CPU affinity to the operating system. [Trial data, CPU results and methodology](benchmarks/README.md#colab-worker-scaling) cover the experimental builds of `9dd7f9a` used for these tests.

## Installation size and memory use

A fresh Git clone of `9dd7f9a` took **237 KiB** including Git history, or **424 KiB** with file sizes rounded up to 4 KiB blocks. The GitHub source ZIP was **58 KiB** compressed and **144 KiB** extracted. These figures exclude Node.js and the Codex CLI. Lev installs no runtime npm dependencies and downloads no model weights.

Before the first judgment, the idle server used **16 MiB of private RAM** and **44 MiB including shared pages**. Workers stay open for reuse after a call, so memory can remain higher afterward. The table shows observed peaks across two runs per workload, rounded to the nearest MiB.

| Live batch | Workers | Peak Lev server RSS | Peak private RAM, full process tree | Peak summed RSS, full process tree |
| --- | ---: | ---: | ---: | ---: |
| 1 public example (index 0) | 1 | 54–55 MiB | 47–48 MiB | 182–184 MiB |
| 100 mixed examples | 4 | 56 MiB | 119 MiB | 569–573 MiB |
| 1,000 public examples | 10 | 63–65 MiB | 279 MiB | 1,363–1,372 MiB |

The full tree includes Lev, Codex and console hosts. Private RAM (USS) excludes shared pages. Resident memory (RSS) includes them, so adding up RSS can count the same pages several times. The server column is already included in the tree's summed RSS.

Measured on Windows 11 with Node.js 26.12.1, Codex CLI 0.178.0 and Luna Low on Standard. Each run used a fresh server and one `batch_judge` call on the [benchmark inputs](benchmarks/README.md). Windows reported the server's peak working set. Tree totals were sampled roughly every 65–96 ms and may miss short spikes. On the second 1,000-item run, Argus 0.8.0 independently measured 277 MiB of private RAM across the same 21 processes. These figures vary with workload and platform.

### Larger workloads

For the short batches below, we repeated the same [100 synthetic items](benchmarks/mixed.json) in order. The [document workload](benchmarks/scheduler.mjs) uses 20 synthetic reports of 30 KiB each. These runs measure resource use on repetitive inputs. They do not estimate accuracy on new examples.

Each workload ran once on a fresh server with the same settings as above. Time covers the call from submission to response. Private RAM includes the whole process tree. The last column is a separate reading two seconds after the response, so it can exceed the highest sample taken during the call.

| Input | Workers / batches | Time | Peak summed RSS | Peak private RAM | Private RAM after 2 s |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2,500 short items | 10 / 10 | 28.96 s | 1,365 MiB | 280 MiB | 284 MiB |
| 5,000 short items | 10 / 10 | 52.96 s | 1,392 MiB | 307 MiB | 301 MiB |
| 10,000 short items | 10 / 20 | 100.47 s | 1,443 MiB | 357 MiB | 349 MiB |
| 20 documents | 5 / 5 | 3.68 s | 710 MiB | 152 MiB | 149 MiB |

The [Windows measurements](benchmarks/windows-memory.json) include the larger workloads and ten repeated calls. All 17,520 labels matched the expected answers. Sampling intervals averaged 80–112 ms per run. Argus measured 358 MiB of private RAM during the 10,000-item call. These Windows tests used the default limit of ten workers. Longer inputs, larger choice sets and queued calls can use more RAM.

**Repeated calls.** One server handled ten consecutive calls of 100 mixed items with four workers. Private RAM measured two seconds after each response rose from **120 MiB after call 1** to **176 MiB after call 10**. The highest in-call sample was 179 MiB. All 1,000 labels came back and 996 were correct.

In a separate 18-call run with the same workload, we checked which ephemeral threads Codex still had loaded after Lev unsubscribed. Each worker had 9–10 of its 18 threads loaded after the last call and zero after about a minute idle. Across the full process tree, private RAM fell from **194 MiB after call 18** to **147 MiB after about 70 seconds idle**. Lev itself used about 19 MiB at both points. This shows delayed thread cleanup in Codex CLI 0.178.0. The workers remained open for reuse, and the test does not establish a long-term memory ceiling.

## Lev vs Jev

In a [December 23 reproduction](benchmarks/README.md#v1100-public-sample-reproduction), Lev v1.10.0 averaged **80.45%** on Colab, **80.35%** on Windows and **80.40%** under WSL 2. The four v1.10.0 Colab calls took a median 13.36 seconds per 1,000 items (74.83 items/s). We rebuilt the exact public sample on Colab and verified the archived Jev score of **78.80%**.

The earlier v1.4.0 format study below used the same 1,000 [Open System One Bench](https://huggingface.co/datasets/dylantom2012/open-system-one-bench) examples with label names. The Jev measurements predate 1.16. We have no matching Jev 1.16 run.

| Metric | Lev v1.4.0 format | Jev archive | Observed difference |
| --- | ---: | ---: | ---: |
| Accuracy on matched examples | 80.72% | 78.80% | +1.92 percentage points |
| Throughput in separate runs | 102.62 items/s | 19.66 items/s | 5.22× as many items/s |
| Mean input tokens per item | 47.90 | 676.41 | 92.92% fewer |
| Estimated API cost per million items | $7.55 | $28.41 | 73.43% lower |
| Estimated cost per million items with Jev 1.16 promo | $7.55 | $14.20 | 46.86% lower |

**How to read the comparison.** [Lev's five Colab trials](benchmarks/README.md#grouped-prompts-on-the-original-public-sample) used 30 workers and took a median 9.74 seconds per 1,000 items. The [archived Jev run](https://github.com/zhlei07/open-system-one/blob/c0217891a36e3d468a7a8feb409fc1f90ae2f92d/out/jev.json) took 508.7 seconds for 10,000 items with eight concurrent requests, one item per request. Only accuracy uses the same subset. The throughput ratio depends on batching, concurrency and the test environment.

On Windows, the four completed calls on the same sample averaged **80.58% accuracy** and exactly **47,903 input tokens per call**. Median call time was **14.46 seconds**, equivalent to 69.17 items/s. Trial 4 failed and is excluded from these summaries.

**Cost assumptions.** Lev uses your Codex subscription and counts toward its limits. The API equivalent uses [GPT-6 Luna rates](https://developers.openai.com/api/docs/models) of $0.10 per million input tokens and $0.50 per million output tokens, without cache discounts. Lev averaged 47.903 input and 5.516 output tokens per item. All differences use unrounded values.

[TypeSafe's standard rate](https://typesafe.ai/pricing) is $0.042 per million input tokens with free output. The $0.021 promotional rate applies only to `jev-1.16.0` through December 31, 2026 UTC. Both estimates assume the archived usage of 6,764,108 input tokens per 10,000 items.

**Batching.** [TypeSafe's Jev API](https://typesafe.ai/pricing) evaluates multiple questions in parallel against one shared `state` per request. We couldn't verify native batching of independent documents in that API. For separate records, the two MCP servers below offer different workflows.

| MCP tool | What one call accepts | Parallelism |
| --- | --- | --- |
| [Lev `batch_judge`](#batch_judge) | Up to 10,000 items, each with its own question and choices | 10 Codex workers by default, configurable up to 50 |
| [baize7815's third-party Jev gateway](https://github.com/baize7815/jev-mcp-open-source/blob/252f2cabe46a7681222bd014f67528c8f12ee24e/README.en.md#batch_judge) | Up to 10 records sharing one set of questions | Up to 3 records at a time |

The [gateway's 128 KB limit](https://github.com/baize7815/jev-mcp-open-source/blob/252f2cabe46a7681222bd014f67528c8f12ee24e/src/workflows.ts#L228-L235) covers serialized tool input. [Lev's 8 MiB limit](#how-batching-works) covers the entire MCP message, with additional input and output budgets. These limits describe how to split work. We have no matching live Jev timing for [Lev's 10,000-item synthetic run](#larger-workloads).

**Earlier label-format experiment.** Before v1.4.0, Lev averaged 79.2% accuracy with label names and 79.8% with descriptions. The archived Jev scores were 78.8% and 79.4% on the same examples. See the [earlier timings and token counts](benchmarks/README.md#label-names-vs-descriptions) and [instructions for reproducing the sample](benchmarks/README.md#rebuilding-the-public-sample).

## Manual setup

1. Install Node.js 22 or newer and either [Codex Desktop for Windows](https://developers.openai.com/codex/app/windows/) or the [Codex CLI](https://developers.openai.com/codex/cli/). Sign in to Codex in the app or run `codex login` and choose ChatGPT. You'll need an account with access to `gpt-6-luna`.
2. From the downloaded project directory, run `npm run setup`. Press Enter to follow your usual Codex login and Enter again for standard service. Type `y` to save after the checks pass.
3. Use the printed settings to [configure your MCP client](#manual-configuration) and restart it. Keep the project directory in place because the entry uses absolute paths.

If PowerShell blocks `npm.ps1`, use `npm.cmd` in place of `npm` for these commands.

Run `npm run doctor` anytime to check the CLI, ChatGPT login and Luna Low model listing. This check sends no judgment and cannot guarantee a live request will succeed. For a shell shortcut, optionally run `npm link` from the checkout to make `lev setup`, `lev doctor` and `lev serve` available. Check the installed Lev version with `lev --version` or `lev -v`.

### Windows Desktop detection

Lev searches Windows `PATH` in order for `codex.exe` (including executable shims), npm's Codex entry point or a recognized pnpm global installation. Lev reads the package path from recognized pnpm 10–12 global layouts without running `.cmd` scripts. When Lev finds the package's native Windows binary, it launches that worker directly so it can stop the process on cancellation. Otherwise it uses the JavaScript launcher. If your pnpm or Volta setup uses a different layout and detection fails, install the standalone CLI or use Codex Desktop.

If no supported CLI is on `PATH`, Lev uses Windows PowerShell to find the newest healthy, Store-signed `OpenAI.Codex` package registered for the current user. Other ChatGPT packages do not qualify. No app launch or manual path changes are needed. Look for `(Desktop)` next to the CLI version in `npm run doctor`.

Lev checks the cached executable or JavaScript entry point before starting a worker and repeats discovery if an update removes it. Restart Lev if an update interrupts a request. If Windows blocks package discovery or the app lacks a compatible CLI, install the standalone CLI. On macOS and Linux, put the executable `codex` in an absolute directory on `PATH`. Lev ignores empty and relative entries and reuses the resolved executable across working directories.

### Choosing a Codex account

Lev uses your own Codex login. Setup lists candidate directories such as `~/.codex`, `~/.codex2` and `~/.codex-work`. Pick one or type an absolute directory to pin a profile. Only the selected profile is checked. Desktop detection leaves profile selection unchanged. For the default profile, sign in to Codex Desktop on Windows. For a custom profile that needs a login, set `CODEX_HOME` to that directory in your shell, run `codex login` with ChatGPT, then rerun setup. API-key-only logins are unsupported.

Setup saves only explicit profile and tier choices to `~/.lev/config.json`. The only supported keys are `home` and `tier`. Unknown keys stop the call so a typo cannot silently select the default account. Run `lev setup` to repair the file. Setup leaves sign-in and client configuration to you. **Environment variables take precedence over saved preferences**, followed by Codex defaults. A client may inherit different variables from your shell. If you change profiles, replace any pinned values in the client's entry and restart it. Choose option 1 and tier `inherit` to clear saved overrides.

### Manual configuration

For **Codex Desktop**, use the app's MCP settings or add the following table to the active [Codex configuration](https://developers.openai.com/codex/mcp/) (normally `~/.codex/config.toml`). Replace both paths with your own. If setup printed a profile or tier, use the same environment settings here.

```toml
[mcp_servers.lev]
command = "C:/Program Files/nodejs/node.exe"
args = ["C:/projects/lev/src/lev.mjs"]
env = { LUNA_SERVICE_TIER = "standard" }
```

For **clients that use JSON** with `mcpServers`, merge the entry from setup or adapt this example.

```json
{
  "mcpServers": {
    "lev": {
      "command": "node",
      "args": ["/absolute/path/to/lev/src/lev.mjs"],
      "env": { "LUNA_SERVICE_TIER": "standard" }
    }
  }
}
```

Restart the client and check that it discovers all fifteen [tools](#tools). The client needs an absolute Node.js executable path or `node` on PATH, plus access to the same Codex installation and profile as Lev. The server waits for MCP messages on stdin, so a silent terminal after `node src/lev.mjs` is expected.

## Tools

### `judge`

Supply a nonempty `question`, a string `text`, and optionally 2–100 distinct string `choices`. The default choices are `["yes", "no"]`.

```json
{
  "question": "Where should this ticket go?",
  "text": "My card was charged twice.",
  "choices": ["billing", "sales", "access"]
}
```

An example response is `billing`.

### `batch_judge`

Supply 1–10,000 independent items. Each item uses the same fields as `judge` and can have its own choices.

```json
{
  "items": [
    {"question": "Is there a deadline?", "text": "Review PR 7."},
    {"question": "Is there a deadline?", "text": "Send the draft by Friday."}
  ]
}
```

An example response is `["no", "yes"]`, returned as JSON in the MCP text content. Lev checks that every answer belongs to its item's choices. A valid label can still be factually wrong. Lev does not produce calibrated probabilities.

### `batch_score`

[Score 1–10,000 texts](docs/score.md) against one rubric. Set `scale` to two inclusive endpoints, such as `[1, 5]`. The scale can contain 2–100 consecutive integers. Lev returns `scores` in input order.

### `batch_rank`

[Rank 1–10,000 texts](docs/rank.md) against one rubric. Each entry in `ranking` contains a zero-based `index` and a `score` from 1 to 100. Ties preserve input order. Setting `top_k` shortens the reply. Lev still scores every text.

### `batch_dedupe`

[Group 2–100 short texts](docs/dedupe.md) by meaning. Each entry in `groups` lists the original zero-based indices, including groups of one. Lev compares every pair, so 100 texts require **4,950 judgments**. Progress counts pairs. Review the groups before removing anything.

### `batch_filter`

[Filter up to 10,000 texts](docs/filter.md) using a condition. Lev returns matching zero-based indices in input order.

### `semantic_search`

[Search up to 10,000 supplied passages](docs/search.md) for a query. Lev returns ranked indices and scores. Only the CLI can search local paths. Run `lev search ./src "payment retry" --dry-run` to inspect the shortlist before sharing excerpts with Codex.

### `batch_evaluate`

[Apply 2–20 named criteria](docs/evaluate.md) to each text. Each entry in `evaluations` maps criterion keys to labels. Each text and criterion pair counts toward the 10,000-judgment limit.

### `batch_extract`

[Extract flat records](docs/extract.md) with string, number, boolean and nullable fields. Supply up to 16 fields and 250 values across all `records`. Lev validates the field names and types. Check the facts against the source.

### `batch_consensus`

[Repeat a judgment](docs/consensus.md) in 2–9 independent turns per batch. Each entry in `results` reports the winning label, vote count and agreement. Ties return a null label. Votes share one call budget and consume usage on every turn.

### `batch_verify`

[Request a supporting quote](docs/verify.md) for each of up to 100 texts. The `verdicts` array includes the first exact match and its UTF-16 offsets. A missing or invented quote produces an abstention. Review whether the quote supports the label.

### `semantic_diff`

[Compare two collections](docs/diff.md) of up to 2,000 records each by stable ID. The `changes` array includes additions, removals and exact matches found locally. Only edited text pairs go to the model for comparison.

### `batch_discover`

[Discover recurring themes](docs/discover.md) from a sample, then classify up to 10,000 texts. Each entry in `categories` pairs a theme with its original zero-based indices. Review the themes before reusing them as fixed choices.

### `batch_adaptive`

[Classify up to 3,000 texts](docs/adaptive.md) and ask for two additional judgments when Luna indicates uncertainty. Each entry in `results` contains a label, an escalation flag and the judgment count. A disagreement between the two reviews returns a null label.

### `batch_optimize`

[Compare a question with two generated variants](docs/optimize.md) using separate training, validation and test sets. The `trials` array reports validation accuracy for each distinct question and test accuracy only for the winner. Generation and evaluation can consume up to five passes.

These three tools share one budget across all passes. Progress counts completed judgments, including generation, and omits the total because later passes depend on earlier answers.

## Per-call budgets

An MCP caller can add `"budget":{"max_workers":2,"max_tokens":50000,"max_duration_seconds":120}` to the tool arguments. All three fields are optional positive integers. Supply at least one. Limits apply to one call after it leaves the queue. Worker caps (1–50) cannot raise the server limit. The duration limit (1–86,400 seconds) stops active workers and further scheduling. Already submitted work can still consume quota.

Token budgets are **soft thresholds**. Codex reports usage after a turn. Lev serializes batches under a token budget and checks input plus output tokens before starting another batch. Cached input is already included. A single turn can exceed the threshold. Missing usage stops further batches. If all items finished in the final turn, Lev returns the completed result. Otherwise it reports a tool error without partial labels. Stderr metering can be disabled independently.

## How batching works

Lev queues tool calls and processes one call at a time using the [configured worker limit](#choosing-a-worker-limit). Each worker reuses one Codex process and creates an ephemeral thread for each batch. Lev captures the profile path and tier when it accepts each call, including queued calls. Changing the login within the same directory requires a restart. Items in a worker batch share one model context. The instructions ask Luna to judge each item independently, but one item can influence another. Use separate calls for records from different trust boundaries. All items use the same general instructions. Include any task-specific criteria directly in the question.

With the default limit and 1,000 short items sharing one question and choice list, the [scheduler](src/work-queue.mjs) uses ten batches of 100. With a limit of 50 the same input uses 40 batches of 25. Each batch contains at most 500 items. Workers take the next available batch as they finish. Lev splits by size before assigning workers. Twenty 30 KiB texts can therefore run in five parallel batches of four. Lev allows 4,096 characters per question, 32,768 per text and 256 per choice. The planner budgets 128 KiB of encoded input including an allowance for keys, 15,000 bytes of encoded choice sets and 1,000 enum entries per batch. Identical choice sets count once. Lev rejects items that exceed these budgets before they enter the queue.

The planner groups items only when the questions and ordered choices match exactly. It keeps the original plan if there are too many distinct tasks, size limits require extra batches, or grouping would exceed a budget or twice the planned batch size. In any batch of two or more items with one shared task, Lev sends the full question and choices once and assigns each text a numeric answer key. Single items and mixed batches use the v1.3.0 format with a question per text. By default, Lev evaluates repeated texts separately. With [result caching](#result-caching) enabled, identical items in a worker batch share one result.

When all grouped batches can run at once, Lev assigns the first worker slots to batches with more label choices. This keeps the same questions, labels and texts together and preserves the original result order. On Windows, Lev processes replies between worker launches so early workers can start while the rest of the pool loads.

Lev supports MCP revisions `2025-06-18` and `2025-11-25`. Complete the initialize request and send `notifications/initialized` before listing or calling tools. Each tool returns text plus structured output under the key described in [Tools](#tools). Send a progress token for counts after each batch. Pings and tool discovery remain responsive during inference. Cancellation removes queued work or stops active workers. Already submitted work can still consume account usage.

Batch validation errors use zero-based item and choice indices. For example, `Item 347: choices must be unique` means the 348th item has duplicate labels. Lev checks item fields in order before checking encoded size budgets. A field error can therefore appear before a size error in an earlier item. Error messages omit submitted keys and values.

Lev rejects invalid UTF-8 and unpaired Unicode surrogates in classification inputs. It pauses input while the client drains a full output stream. Cancelling a queued request immediately releases its ID, slot and byte reservation. Each input line may contain up to 8 MiB. Lev accepts up to 32 outstanding calls with a combined budget of 16 MiB for request frames and expanded pairs in deduplication and semantic diff. It rejects calls whose worst-case encoded reply exceeds a 2 MiB budget. Split oversized calls and retry busy responses after earlier work finishes. Progress tokens and request IDs may be integers or strings up to 256 UTF-16 units.

Closing stdin drains accepted calls for piped clients. Send cancellation before disconnecting to stop work, or terminate Lev with SIGINT or SIGTERM. Lev waits up to two seconds for a retiring worker to release its pipes. Detached descendants can outlive the launcher. An abrupt process kill bypasses cleanup.

Each worker batch gets 90 seconds for up to 25 items and up to 8 KiB of encoded input. The timeout increases gradually with item count or input size, reaching 180 seconds at 100 items or 128 KiB, whichever comes first. Above 300 items, the allowance is 0.6 seconds per item, up to 300 seconds. Allow extra client time for multiple batches. Split large calls when working with long texts or tight timeouts.

During initialization or thread creation, Lev can replace one worker across the entire call. A worker exit, broken pipe, reported connection failure without an HTTP response, service overload or HTTP 502–504 can trigger replacement. The replacement shares the original batch deadline. Lev does not retry authentication failures, rate limits, timeouts, invalid answers or any turn once submission begins. When a batch fails, Lev stops assigning work, waits for outstanding batches and returns an error without partial labels. Manually repeating a failed call can consume additional quota.

## Configuration and privacy

| Environment variable | Behavior |
| --- | --- |
| `CODEX_HOME` | Set an absolute directory to select a specific profile. An empty value falls back to saved preferences, then the default Codex login. |
| `LUNA_SERVICE_TIER` | `standard` or `priority`. Falls back to the saved tier, then Codex. |
| `LUNA_MAX_WORKERS` | Per-server limit at startup. Use 1–50 or [a preset](#choosing-a-worker-limit). Defaults to 10. |
| `LUNA_CACHE_DIR` | Optional absolute path to a private local cache directory. Leave unset to disable. See [result caching](#result-caching). |
| `LUNA_STATS` | Set to `1` to save [local usage history](#local-usage-history). Defaults to `0` (off). |
| `LUNA_PROJECT` | Optional project name for saved history. Defaults to `default`. |
| `LUNA_METER` | Accepts only `1` (default) or `0` (off). Lev writes JSON lines to stderr with validated input, cached input and output token counts and service tier when available. Separate `batch_failure` records describe failed attempts, including recovered ones. |
| `LUNA_REQUIRE_CLEAN_PROFILE` | Set to `1` to reject a profile with `AGENTS.md` or `AGENTS.override.md` at its root, or if Lev cannot check those files. Defaults to `0`. |

Lev asks Codex to omit environment and permission messages and disables unused tool features. Codex can still include global instructions from the selected profile. These instructions can add tokens or influence labels. By default, `lev doctor` and `lev setup` warn when they detect either file.

For predictable prompts, select a trusted, signed-in `CODEX_HOME` without those files and set `LUNA_REQUIRE_CLEAN_PROFILE=1` in your MCP client's environment. Lev checks before starting workers and again before each batch, even on reused workers. This check covers only the two instruction files above. Other Codex profile settings still apply. Lev leaves the files in place and never copies login credentials.

Lev sends your text, questions and choices to OpenAI through Codex. Live calls consume account usage. Use only data you have permission to send. Keep credentials out of MCP configuration and Git. Workers use read-only temporary workspaces and request low reasoning effort.

Lev uses the experimental Codex app-server interface. It reads the bundled model catalog once per active profile and uses a temporary catalog to disable code-only tooling when needed. It leaves the installed catalog unchanged. Before sending input, Lev checks the reported thread ID, OpenAI provider, model, approval policy and read-only sandbox. Lev accepts a matching turn's answer only after completion. It rejects duplicate answer keys and ignores commentary. Tool restrictions depend on Codex honoring the requested settings. Development used Codex CLI 0.178.0 and 0.179.0 on Windows. CLI changes may affect compatibility. Lev is an independent project.

`lev doctor`, `lev setup` and the server check the cache path and usage history settings before starting work. Setup includes explicit cache and history settings in the generated MCP entry. It includes the project name when history is enabled. These settings stay out of `~/.lev/config.json`.

## Result caching

`batch_extract`, `batch_verify`, `batch_consensus`, `batch_discover`, `batch_adaptive` and `batch_optimize` bypass the local result cache, including duplicate removal. They reuse the same worker pool as other tools.

Fully cached batches count as completed work with zero tokens in usage history and per-call budgets. For partial hits, Lev counts only the turn for the remaining items. If Codex omits usage for that turn, a token budget prevents the next batch from starting.

Set `LUNA_CACHE_DIR` to a trusted, private absolute directory and restart Lev to reuse results across calls and restarts. Only exact matches on text, question, ordered choices, Lev version, model, effort, profile path and configured tier qualify. Hits skip inference and emit no token record. Misses share a batch with other misses, so model context and answers can differ from an uncached run. Identical misses within a worker batch are evaluated once.

Lev stores a digest, choice index and timestamp in up to 65,536 slots under `lev-v1`. Collisions evict older entries. Entries expire after seven days and can remain on disk until replaced. Digests can reveal predictable inputs through guessing. Keep the directory private and separate by account. Clear it after changing login, profile instructions or model settings. Stop Lev and remove the dedicated `lev-v1` subdirectory to purge it. On Windows use a drive-qualified path. Unset the variable for fresh judgments. The live benchmark runners disable the local result cache.

## Local usage history

Set `LUNA_STATS=1` and restart Lev to save one summary per scheduler call to `~/.lev/usage.jsonl`. Summaries include the start time, source, operation and requested service tier. The [dashboard](docs/dashboard.md) reads the last 30 days and temporary progress files in `~/.lev/active`. Optional `LUNA_PROJECT` groups calls under a name of 1 to 64 ASCII letters, digits, dots, hyphens or underscores. The default is `default`. Keep project names free of personal information.

Run `lev stats today`, `lev stats 2026-12-21` or `lev stats all movies`. The JSON report includes project totals, completed items, failed calls and attempts, token counts, elapsed processing time and throughput. Dates use local call start time. Cached tokens are part of input. Totals include reported usage from failed turns, even when their answers were invalid. The benchmark runners disable history. Missing telemetry and failed calls can leave totals incomplete. Check `complete` before interpreting them. Abrupt exits may leave no record.

History is independent of stderr metering. No text, prompts, answers, profile paths or errors are saved. The report skips malformed records and records that would make a total exceed the safe integer range. Each skipped record increments `invalid_records` and sets `complete` to false. The file grows until you remove it. Stop Lev before deleting it.

## Development

- [Contributing and offline tests](CONTRIBUTING.md)
- [Benchmark instructions and results](benchmarks/README.md)
- [Example MCP configuration](examples/mcp.json)

The original `luna.mjs` entry point remains available for existing configurations.

## Troubleshooting

- If the client cannot launch Codex, run `npm run doctor` with the same environment. On Windows, check [Desktop detection](#windows-desktop-detection) or use the standalone CLI. On macOS and Linux, check that the client can find `codex` on PATH.
- If the catalog check fails, update Codex Desktop or the standalone CLI, restart Lev and rerun doctor. With a standalone CLI, you can also check `codex debug models --bundled`. If Luna is missing, check your sign-in and account access.
- If you move the checkout or Node executable, rerun setup to generate new paths.

## Release and license

Lev is distributed from source. The package stays private to prevent accidental npm publication. See the [MIT license](LICENSE), [security guidance](SECURITY.md) and [changelog](CHANGELOG.md).
