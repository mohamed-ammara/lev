# Evaluating Lev

When comparing versions, run `lev doctor` and keep the profile, worker limit, service tier and input the same. Global Codex instructions can change token counts and labels.

## v1.5.0 live checks

On December 21, 2026 we tested the local v1.5.0 build based on `17468c3` on Windows with Node 26.12.1, Codex CLI 0.179.0 and GPT-6 Luna Low on Standard. Each call used a fresh server. Times cover the MCP tool call after discovery. Token counts are per call and include all worker batches.

| Workload | Trials | Worker limit | Batches per call | Result in each trial | Seconds in trial order | Input / output tokens |
| --- | ---: | ---: | ---: | --- | --- | ---: |
| `batch_score` | 3 | 10 | 2 | 30/30 exact scores | 3.24, 3.78, 3.54 | 1,087 / 142 |
| `batch_rank` | 3 | 10 | 2 | 6/6 relevant in the top six | 3.29, 4.74, 3.79 | 1,716 / 142 |
| `batch_dedupe` | 3 | 10 | 5 | All 8 groups correct | 4.32, 4.14, 5.32 | 4,790 / 535 |
| `batch_judge` on the [public sample](#rebuilding-the-public-sample) | 1 | 30 | 30 | 812/1,000 labels correct | 14.71 | 47,903 / 5,953 |
| `batch_judge` on [mixed.json](mixed.json) | 1 | 10 | 4 | 100/100 labels correct | 5.94 | 4,794 / 544 |

We rotated the order of the three new tools across rounds and reused the same synthetic tickets. Scoring used five priority levels from feature requests to outages affecting everyone. Ranking selected six reports of missing password reset emails from 30 tickets. Deduplication compared all 120 pairs of 16 reports. The returned groups matched four triples and four singletons, with no missing or extra duplicate pairs. Expected answers stayed out of the requests.

All 11 calls completed and all 61 batches reported usage. No cached input tokens were reported. Memory sampling was incomplete on the public call. These small, repeated examples check specific behaviors. They cannot establish general accuracy or a speed improvement over previous releases.

## v1.4.0 task grouping

Two Colab studies on December 19, 2026 compared v1.3.0 (`2190cde`) with v1.4.0-rc.1 using GPT-6 Luna Low on Standard, Node 24.24.0 and Codex 0.179.0. The Linux x86-64 runtime reported eight logical CPUs and 50.99 GiB RAM. Each trial started a fresh Lev server. Timing covers the MCP tool call after discovery. We waited ten seconds between trials. Both versions received identical MCP inputs, and the scorer kept expected answers out of the prompts.

### Grouped prompts on the original public sample

The [Lev vs Jev comparison](../README.md#lev-vs-jev) uses the [original public sample](#rebuilding-the-public-sample) with 250 items each from SST-2, Emotion, AG News and Banking77. This is a different sample from the two public workloads below. We tested the grouped prompt format as Variant D on the v1.3.0 runtime before release. On this sample, we verified that v1.4.0 produces the same batch order, prompts and output schemas as Variant D.

Each call used 30 workers and 30 batches with Luna Low on Standard. All 150 batches reported usage. The same 1,000 examples appeared in each round.

| Round | Correct | Seconds | Input tokens | Output tokens |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 807 | 17.6817 | 47,903 | 5,508 |
| 2 | 802 | 13.3405 | 47,903 | 5,707 |
| 3 | 816 | 9.7443 | 47,903 | 5,537 |
| 4 | 805 | 8.8043 | 47,903 | 5,492 |
| 5 | 806 | 8.5028 | 47,903 | 5,336 |

Lev returned 4,036 correct labels in 5,000 judgments. The [archived Jev predictions](label-results.json) scored 788 correct on the 1,000 matching rows in one pass. We used Lev's median call time and the [Jev benchmark's full wall time](https://github.com/zhlei07/open-system-one/blob/c0217891a36e3d468a7a8feb409fc1f90ae2f92d/out/jev.json) for throughput. Jev timing and token counts cover all 10,000 rows in that run.

### Windows reproduction at 30 workers

An independent tester reported five trials with Lev v1.4.0 at `1ba3d89` on Windows 11 Pro, a Ryzen 5 PRO 5650U (6 cores, 12 threads) and 15.31 GiB RAM. The tester used Node 24.22.1, Codex 0.179.0, Python 3.14.7, PyArrow 26.0.1 and psutil 7.2.2. They rebuilt the [original public sample](#rebuilding-the-public-sample) from all 12 verified sources and confirmed its SHA-256. Each trial used a fresh server, Luna Low on Standard, 30 workers and `measure.py --live`, with ten seconds between trials.

| Trial | Correct / 1,000 | Seconds | Input | Cached | Output | Peak private MiB |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 809 | 12.0346 | 47,903 | 0 | 5,358 | 599.52 |
| 2 | 807 | 17.4959 | 47,903 | 1,408 | 5,684 | 616.74 |
| 3 | 804 | 16.8804 | 47,903 | 2,432 | 5,932 | 617.77 |
| 4 | Failed | ~19 | — | — | — | — |
| 5 | 803 | 11.6224 | 47,903 | 0 | 5,337 | 619.12 |

All four completed calls observed 30 Codex processes and metered 30 of 30 batches. Across the same 1,000 items repeated four times, 3,223 of 4,000 labels were correct (80.58%). The calls averaged 53.481 tokens per item and 613.29 MiB peak private memory. Dividing 1,000 by the median duration of 14.4575 seconds gives 69.17 items/s. The median of the four individual throughputs was 71.17 items/s.

Trial 4 returned `tools/call failed`. The old helper discarded the reason. Its elapsed time was approximate and its token usage is unknown. The summaries above exclude that attempt. These five trials cannot establish a failure rate or attribute timing differences to the OS, hardware, network or service load.

### Three rounds across five workloads

All 960 worker batches reported usage across 138,000 judgments. We rotated the workloads and reversed the version order for each workload between rounds. The columns show the three trials in order. Total tokens include input and output, with cached tokens already included in input.

| Workload | Workers | Build | Correct | Seconds | Total tokens |
| --- | ---: | --- | --- | --- | --- |
| Balanced public | 30 | 1.3.0 | 776 / 774 / 779 | 9.43 / 13.55 / 7.80 | 90249 / 90637 / 90253 |
| Balanced public | 30 | 1.4.0-rc.1 | 797 / 797 / 802 | 8.59 / 9.52 / 7.28 | 52930 / 53039 / 52736 |
| Uneven public | 30 | 1.3.0 | 793 / 795 / 793 | 8.08 / 8.84 / 9.41 | 87750 / 87755 / 87757 |
| Uneven public | 30 | 1.4.0-rc.1 | 799 / 794 / 795 | 19.99 / 12.06 / 22.40 | 58756 / 59015 / 59241 |
| Unique questions | 30 | 1.3.0 | 996 / 999 / 999 | 7.51 / 7.66 / 16.97 | 58240 / 58240 / 58240 |
| Unique questions | 30 | 1.4.0-rc.1 | 995 / 1000 / 1000 | 16.71 / 16.20 / 9.64 | 58240 / 58240 / 58240 |
| Repeated synthetic | 10 | 1.3.0 | 9544 / 10000 / 10000 | 107.60 / 104.31 / 105.50 | 457355 / 457401 / 457704 |
| Repeated synthetic | 10 | 1.4.0-rc.1 | 10000 / 9501 / 10000 | 79.17 / 80.70 / 85.13 | 263007 / 263107 / 263435 |
| Repeated synthetic | 50 | 1.3.0 | 9970 / 9960 / 9990 | 25.99 / 33.65 / 25.25 | 461851 / 460961 / 461602 |
| Repeated synthetic | 50 | 1.4.0-rc.1 | 10000 / 10000 / 10000 | 28.91 / 19.59 / 27.96 | 266500 / 266725 / 266517 |

The two 1,000-item public samples used bare labels from the [pinned evaluation split](#rebuilding-the-public-sample). We excluded the original sample and duplicate texts using case-insensitive matching, then sampled without replacement with seed 20261219. In SST-2, AG News, Emotion and Banking77 order, the balanced sample had 250 each and the uneven sample had 30, 180, 90 and 700. The candidate improved balanced accuracy by 2.23 percentage points. On the uneven sample, overall accuracy rose by 0.23 points, while AG News fell by 2.22 and Emotion by 1.11. Repeating the same examples limits what these differences tell us about new data.

The unique workload used 1,000 distinct ticket ID questions with equal numbers of matches and near misses. Both versions produced identical prompts and schemas for this workload. Their timing difference illustrates the variability of live measurements. Each synthetic call repeated [100 items](mixed.json) in order 100 times. The candidate grouped them by ten tasks into 20 batches of 500 at ten workers or 50 batches of 200 at 50 workers.

### Five rounds at ten workers

We repeated the 10,000-item synthetic call with four candidate batch limits and a v1.3.0 control. Each configuration ran once in each of the five positions. All 850 batches reported usage. Times are medians and tokens are means per call. Errors cover 50,000 judgments per row.

| Build | Batch sizes per call | Errors | Seconds | Total tokens | Uncached input |
| --- | --- | ---: | ---: | ---: | ---: |
| 1.3.0 | 20 × 500 | 1,050 | 104.99 | 457,524 | 23,628 |
| Candidate | 50 × 200 | 0 | 83.66 | 266,415 | 67,845 |
| Candidate | 40 × 250 | 0 | 83.33 | 265,364 | 74,775 |
| Candidate | 30 × 333 + 10 × 1 | 0 | 84.75 | 265,745 | 106,397 |
| Candidate | 20 × 500 | 0 | 79.64 | 263,171 | 77,704 |

Only the benchmark changed batch limits. For 333 we forced three batches of 333 and one single item per task because the normal planner would balance each task into four batches of 250. Both sizes scored perfectly in that condition.

Six control batches contained all 1,050 errors, including two with 450 errors each in round four. The earlier candidate trial with 499 errors used the same 500-item prompt and schema hashes as the five later perfect runs. That earlier trial had no per-batch scores. The cause remains unknown. Lev retains the 500-item ceiling. These trials cannot establish a universally optimal batch size or a reduction in subscription usage.

## v1.3.0 Codex settings

We ran two comparisons on Google Colab Linux (8 logical CPUs, 51 GiB RAM) with Node 24.24.0, Codex CLI 0.179.0 and GPT-6 Luna Low on Standard. Each trial started a fresh server, completed discovery, waited two seconds and timed one `batch_judge` call. Trials were separated by a 10-second cooldown. Input counts include cached tokens.

**Public sample.** We used the [same 1,000 bare-label examples](#rebuilding-the-public-sample) in five rounds at 30 workers. We varied two things independently in the v1.3.0 candidate. One change omitted environment and permission messages and disabled incremental tools and experimental user input. The other encoded repeated questions once and referred to them by task key. All four variants used the same output schemas and 30 batches per trial. All 600 batches reported usage.

| Variant | Codex settings | Questions | Correct / 5,000 | Mean input | Mean output | Median time |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| A | Previous | Direct | 3,939 | 97,133 | 6,349 | 9.46 s |
| B | Reduced context | Direct | 3,946 | 84,421 | 6,349 | 10.00 s |
| C | Previous | Task keys | 3,898 | 85,573 | 6,341 | 9.12 s |
| D | Reduced context | Task keys | 3,908 | 72,931 | 6,757 | 14.08 s |

The round orders were ABDC, BCAD, CDBA, DACB and DCAB. Direct questions scored higher in all five rounds under both settings. Lev v1.3.0 uses B. The README compares A and B to isolate the settings change. The same examples appeared in every round, so the 5,000 judgments per variant cover 1,000 unique inputs.

**Repeated synthetic items.** We compared the v1.2.2 release (`99107ba`) with the revised v1.3.0 candidate. Each call repeated [100 items](mixed.json) in order 100 times. We verified identical request frames, direct questions, classification instructions and output schemas between versions at each worker limit. The 10-worker runs used 20 batches of 500 and the 50-worker runs used 50 batches of 200. All 420 batches reported usage.

| Workers | Version | Seconds in rounds 1 / 2 / 3 | Errors in rounds 1 / 2 / 3 | Mean input | Mean cached | Mean output |
| ---: | --- | --- | --- | ---: | ---: | ---: |
| 10 | 1.2.2 | 104.80 / 101.15 / 105.08 | 0 / 0 / 25 | 411,562 | 148,083 | 52,039 |
| 10 | 1.3.0 | 105.93 / 104.37 / 109.34 | 0 / 75 / 50 | 403,020 | 301,653 | 54,317 |
| 50 | 1.2.2 | 32.37 / 23.67 / 33.50 | 0 / 0 / 0 | 430,121 | 121,856 | 50,665 |
| 50 | 1.3.0 | 25.79 / 35.00 / 25.96 | 12 / 0 / 0 | 409,050 | 298,368 | 52,738 |

At 50 workers v1.3.0 ran first in rounds 1 and 3, and v1.2.2 ran first in round 2. The order was reversed at 10 workers. Mean times at 50 workers were 29.85 s and 28.92 s respectively for v1.2.2 and v1.3.0. The larger difference in medians is sensitive to run order and timing variation. Repeated inputs also favor cache reuse.

Dividing the drop in mean input tokens by the number of batches gives about 424 tokens per batch on the public sample and 427 and 421 on the synthetic workload at 10 and 50 workers. Output tokens rose on the synthetic workload, so total token savings were smaller (1.35% and 3.95%). These measurements depend on the Codex version and profile.

## Colab worker scaling

These runs used Google Colab Linux (AMD EPYC 7B12, 8 logical CPUs, 51 GiB RAM), Node 26.12.1, Codex CLI 0.178.0 and Luna Low on Standard. Each experimental copy of `9dd7f9a` changed only the worker limit. The current server exposes that limit as `LUNA_MAX_WORKERS`.

Each run started a fresh server, completed MCP discovery, waited two seconds and timed one `batch_judge` call from submission through receipt of the response. The synthetic input cycled [mixed.json](mixed.json) 100 times in order. The [public sample](#rebuilding-the-public-sample) used 1,000 examples with bare labels. The table follows execution order. All 440 batches reported usage. Cached tokens are included in input. RAM is the highest sampled private working set (USS) across Lev and its descendants during each call, in MiB.

| Workload | Round | Workers | Seconds | Correct | Input | Cached | Output | RAM |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| synthetic | 1 | 30 | 39.4753 | 10000 | 417686 | 34432 | 52301 | 947.46 |
| synthetic | 1 | 40 | 29.0154 | 9927 | 424221 | 130658 | 51053 | 1212.81 |
| synthetic | 1 | 50 | 33.8038 | 9990 | 430128 | 91392 | 50780 | 1477.13 |
| synthetic | 2 | 40 | 37.9043 | 9889 | 423898 | 128000 | 50855 | 1207.50 |
| synthetic | 2 | 50 | 22.7780 | 10000 | 430126 | 129024 | 50550 | 1503.39 |
| synthetic | 2 | 30 | 38.9744 | 9983 | 417668 | 50304 | 52534 | 950.54 |
| synthetic | 3 | 50 | 24.3978 | 10000 | 430122 | 123648 | 50550 | 1501.23 |
| synthetic | 3 | 30 | 46.7551 | 10000 | 417664 | 33536 | 51342 | 946.92 |
| synthetic | 3 | 40 | 30.7777 | 9926 | 423882 | 129280 | 51114 | 1210.77 |
| public | 1 | 10 | 14.8051 | 794 | 71059 | 0 | 6127 | 312.43 |
| public | 1 | 30 | 8.2049 | 790 | 97071 | 0 | 6344 | 746.42 |
| public | 1 | 40 | 15.5663 | 779 | 110073 | 0 | 6452 | 1036.08 |

Each synthetic run used one batch per worker (333–334, 250 or 200 items respectively). The 40-worker runs made 73, 111 and 74 errors. The experiment varied both concurrency and batch boundaries, so the cause remains uncertain. The public sample used 100, 33–34 or 25 items per batch respectively. A cap of 50 would still schedule only 40 batches for these 1,000 items.

The [per-run data](colab-scaling.json) includes input hashes, observed processes, sampling intervals and memory after each response. The synthetic hash covers the 100-row source before repetition. Repeating every 100 rows produced **one distinct payload** at 50 workers, two at 40 and 30 at 30. Cached input was 21–30%, 30–31% and 8–12% respectively. The public trials ran sequentially with zero cached input. With one run per setting, timing variance is unknown. Cache reuse, execution order and service load complicate comparisons.

Two earlier single runs used the same synthetic workload. Each completed 20 identical batches of 500 items, with 10,000 correct labels. Only the summary figures below are available for these two runs. The archived trial file covers the rotated trials. We did not test the 20-worker preset on the public sample.

| Workers | Seconds | Input | Cached | Output | Peak private MiB |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 102.0819 | 411432 | 130560 | 51293 | 405.23 |
| 20 | 53.2803 | 411790 | 120408 | 51294 | 684.68 |

### CPU affinity

We separately pinned Lev and its descendants to subsets of the same VM's logical CPUs with Linux `taskset`. The first four CPUs corresponded to separate reported cores. Eight included their SMT siblings. One run per cell used the same 10,000 synthetic items. The original monitor reported the requested worker counts and zero affinity violations. The archive lacks per-process CPU masks, so the affinity checks cannot be independently verified from it.

| Logical CPUs | 10 workers | 30 workers | 50 workers |
| ---: | ---: | ---: | ---: |
| 1 | 105.44 s | 42.53 s | 32.06 s |
| 2 | 105.10 s | 43.26 s | 25.82 s |
| 4 | 101.07 s | 40.33 s | 24.51 s |
| 8 | 101.30 s | 37.83 s | 22.75 s |

The [affinity results in execution order](colab-affinity.json) record observed workers, errors, tokens, cache hits, sampling intervals and private RAM. All 400 batches reported usage, totaling 5,655,560 input and output tokens. Of 120,000 labels, 119,949 were correct. The four-CPU runs accounted for all errors (50 with ten workers and one with 30).

With 50 workers, sampled peak private RAM rose from 1,083 MiB on one logical CPU to 1,473 MiB on eight. The VM, remote service load and caching can affect these measurements. They do not establish an optimal worker count for other machines.

### Running a comparison

To exercise the same synthetic workload from the repository root, use Node and a POSIX shell. The last command consumes account usage. The CLI runner includes startup and shutdown in its timings, unlike the Colab measurements.

```sh
node -e "const fs=require('node:fs'), rows=require('./benchmarks/mixed.json'); fs.mkdirSync('local',{recursive:true}); fs.writeFileSync('local/mixed-10k.json',JSON.stringify(Array(100).fill(rows).flat()))"
LUNA_MAX_WORKERS=30 LUNA_SERVICE_TIER=standard npm run benchmark -- local/mixed-10k.json --live
```

To match the Colab timing boundary, use the optional [measurement script](measure.py) with Python 3.11+ and psutil. The following live commands consume account usage. The second requires Linux and available CPUs 0–3.

```sh
LUNA_MAX_WORKERS=30 python benchmarks/measure.py local/mixed-10k.json --live
LUNA_MAX_WORKERS=50 python benchmarks/measure.py local/mixed-10k.json --live --cpus 0,1,2,3
```

The script selects Standard, waits two seconds after discovery, samples the process tree during the call and reads retained memory two seconds later. Sampling pauses are 50 ms or 250 ms with affinity, plus collection time. Short peaks or processes can be missed. The script validates labels, worker limits and frame size with the Node runner before starting Lev. It sends the same compact UTF-8 request. Compare `expected_batches` and `metered_batches` in the result. Missing or invalid usage yields `meteringComplete` set to false and null totals. `sampling_complete` is false when a call fails, times out, or process enumeration or access restrictions prevent a full sample. Failed calls have no retained-memory measurement. The script applies `taskset` when requested and does not audit individual process masks. This script recreates the measurement procedure on the current code. The historical runs used experimental copies.

[Windows memory data](windows-memory.json) lists four fresh servers followed by ten calls on one server. The 20-item run used the scheduler documents. Other inputs cycled the mixed rows. Memory is in MiB, interval in seconds and retained memory was sampled after two seconds. The original sample streams, initial small Windows trials, clone size and separate 18-call cleanup trace are unavailable as raw logs.

### Diagnosing failed trials

Use the full `--live` flag. The Python script allows 30 seconds for initialization and discovery. The call deadline defaults to the larger of 360 seconds and 310 seconds per wave of batches. A wave holds up to the configured worker limit. Override these limits with `--discovery-timeout` and `--call-timeout` in seconds. A timeout stops the server and its workers.

Capture stdout even when `measure.py` exits nonzero. A failed MCP call emits a JSON report with a sanitized `error`, elapsed `seconds`, and available sampling and batch counts. If discovery fails before the call, `seconds` is null. Failed trials have null `correct` and token totals and `meteringComplete: false`. Keep failures in the trial log and exclude them from accuracy and speed calculations.

Starting in v1.4.3, `metered_batches` includes failed turns with valid usage. The subset `failed_metered_batches` counts those turns. A failed turn can consume quota even when Codex sends no usage record. Missing, dropped or invalid records prevent complete token totals.

Each entry in `batch_failures` gives the public reason, one-based batch number and worker slot, attempt number, phase, milliseconds since the batch started and whether Lev initiated a replacement. A slot can host different processes. A recovered attempt appears here even on success. Failures outside workers can leave this list empty. The helper never copies raw Codex stderr or classification inputs into these records.

## Benchmark runner

The benchmark runner accepts a JSON array of classification examples. Each example has the same fields as `judge` plus an `expected` label. Only questions, texts and choices are sent for inference. The runner scores responses locally.

From the repository root, check the example file without sending anything.

```sh
npm run benchmark -- examples/questions.json
```

To run the examples through your current Codex login, add the live flag. This consumes account usage.

```sh
npm run benchmark -- examples/questions.json --live
```

The live JSON reports the configured cap (`workerLimit`), scheduled concurrency after splitting (`workers`), batch count (`scheduledRequests`), accuracy, elapsed time including startup, throughput, and metered tokens. Cached input tokens are a subset of input tokens. Missing or partial usage sets `meteringComplete` to false and totals to null. The three examples are a smoke test. Use a larger labeled sample to measure quality.


## Scheduler comparison

The [raw measurements](scheduler-results.json) cover three pairs of fresh processes on Windows using Node 26.12.1, Codex 0.178.0, Luna Low and standard service. Each run classified the same 20 synthetic 30 KiB reports, with a short result and repetitive padding. Both policies use identical prompts and five batches of four. The old policy chose one worker by item count. The revised policy chooses five after splitting. Timing starts at dispatch and includes worker startup through the final label.

| Policy | Seconds per run | Mean | Correct | Mean input tokens | Output per run |
| --- | --- | ---: | ---: | ---: | ---: |
| Before | 11.84, 12.39, 11.93 | 12.05 | 60/60 | 97,975 | 155 |
| After | 5.12, 6.45, 4.90 | 5.49 | 60/60 | 97,972 | 155 |

Elapsed time fell 54.5% for this workload. Repeated synthetic text tests scheduling and does little to measure reading comprehension. One additional end-to-end run scored 100/100 in 6.23 seconds on mixed examples and 791/1,000 in 19.18 seconds on the public set. The public workload uses ten workers under both policies.

The scheduler harness always uses ten slots. Both policies execute their reported splits directly, without regrouping tasks. The current engine still shares a question within an already homogeneous batch, so token counts can differ from the historical results. For historical runs in a POSIX shell, set `export LUNA_MAX_WORKERS=10 LUNA_SERVICE_TIER=standard` before running either harness.

Run `node benchmarks/scheduler.mjs documents before` and `node benchmarks/scheduler.mjs documents after` for offline plans. Append `--live` to each command for real inference. Run before/after, after/before, before/after in separate processes. Substitute `edge` to compare fixed and balanced 5,001-item splits, or `mixed` for the short control. The harness replays scheduling policies with the current engine.

## Historical release comparison

Runs used Luna Low, standard service, Windows, Node 26.12.1 and Codex CLI 0.178.0. The [trial data](trials.json) compares the pre-review working tree (A) with the revised implementation (B). Each version ran three times in A/B, B/A, A/B order. Each run used a fresh server, first with the [100 synthetic examples](mixed.json) and then a separate fresh server with the same 1,000 public items. Timing includes startup and shutdown. All calls completed. Values below are means.

| Workload | Version | Seconds | Accuracy | Input tokens | Output tokens |
| --- | --- | ---: | ---: | ---: | ---: |
| Mixed, 4 × 25 | A | 7.656 | 100% | 6,848 | 544 |
| Mixed, 4 × 25 | B | 6.764 | 100% | 6,568 | 544 |
| Public, 10 × 100 | A | 17.364 | 78.53% | 71,542 | 6,130 |
| Public, 10 × 100 | B | 15.804 | 78.87% | 71,276 | 6,130 |

Both versions classified all ten deadline items correctly in each mixed run. A used a deadline-specific prompt and synchronous catalog discovery. B used a general prompt and shared asynchronous discovery. This comparison measures the combined change. Small differences in accuracy can arise from model variability. The public samples overlap across trials, so they represent 1,000 distinct examples. Network conditions, service load and caching can affect timing. Mean cached inputs were 640 tokens for both public variants and zero for mixed. The [provenance manifest](provenance.json) identifies the original local A source by file hashes and the staged tree preceding the scheduler revision. The original A source is excluded, so the full historic comparison cannot be rerun from this distribution alone.

### Batch distribution experiment

For a single scheduling comparison we cycled the 100 mixed examples in order to 5,001 items. Both runs used the revised engine and ten workers, timed from dispatch through the last answer. The old split (ten groups of 500 plus one of 1) took 87.16 seconds and used 206,525 input and 25,542 output tokens. Balancing (one group of 251 and nineteen of 250) took 53.58 seconds and used 212,418 input and 25,400 output tokens. Both returned 5,001 correct answers. This is a repeated synthetic workload and a single comparison. More requests may increase overhead on other workloads.

## Label names vs descriptions

We ran the same 1,000 examples in the same order through Luna Low on Standard service using Codex CLI 0.178.0 on Windows. Each trial started a fresh server and used ten parallel requests of 100 items. The order was descriptions, names, names, descriptions. All 40 requests completed with usage reported. [Raw trial results](label-results.json) include the workload hashes and archived Jev scores.

| Dataset (250 items each) | Lev names | Lev descriptions | Change |
| --- | ---: | ---: | ---: |
| SST-2 | 91.8% | 93.8% | +2.0 pp |
| Emotion | 59.6% | 61.8% | +2.2 pp |
| AG News | 90.0% | 88.4% | −1.6 pp |
| Banking77 | 75.4% | 75.2% | −0.2 pp |
| **Overall** | **79.2%** | **79.8%** | **+0.6 pp** |

| Lev option format | Correct in each run | Mean seconds | Mean input tokens | Mean output tokens |
| --- | --- | ---: | ---: | ---: |
| Names | 793, 791 | 16.47 | 71,439 | 6,127.5 |
| Descriptions | 796, 800 | 34.96 | 83,663 | 15,960 |

Changes are in percentage points. Timings include startup and shutdown. Cached tokens are included in input. Token counts measure usage, not subscription charges. Two repeats on one sample provide limited evidence about other workloads.

The [upstream Jev runner](https://github.com/zhlei07/open-system-one/blob/c0217891a36e3d468a7a8feb409fc1f90ae2f92d/fair_jev.py) maps label names to descriptions as criteria. Lev uses the same 89 description strings as answer choices and scores them by their original label positions. Only the option format changed between Lev conditions. Lev retained its dataset-specific questions, so the two systems did not receive identical prompts.

## Rebuilding the public sample

The [Open System One Bench](https://huggingface.co/datasets/dylantom2012/open-system-one-bench) evaluation uses the [upstream split procedure](https://github.com/zhlei07/open-system-one). Source data stays outside Git. Follow the terms of each dataset. The optional Python helper requires Python 3.11+ and PyArrow (tested with 26.0.1). No Python packages are needed for Lev itself.

1. Place the benchmark files `options.json`, `predictions.jsonl` and `split_indices.json` in `local/osb/`.
2. Download the following Hugging Face Parquet splits to the same folder. Rename each file to `<name>_<split>.parquet`, for example `sst2_train.parquet`.

| Name | Source | Splits |
| --- | --- | --- |
| sst2 | [stanfordnlp/sst2](https://huggingface.co/datasets/stanfordnlp/sst2/tree/main/data) | train, validation |
| ag_news | [fancyzhx/ag_news](https://huggingface.co/datasets/fancyzhx/ag_news/tree/main/data) | train, test |
| emotion | [dair-ai/emotion](https://huggingface.co/datasets/dair-ai/emotion/tree/main/split) | train, test, validation |
| banking77 | [mteb/banking77](https://huggingface.co/datasets/mteb/banking77/tree/main/data) | train, test |

Run the following from the project root.

```sh
python benchmarks/sample.py local/osb
LUNA_MAX_WORKERS=10 LUNA_SERVICE_TIER=standard npm run benchmark -- local/osb/public.json
```

After verifying the sample hash, the helper prints the archived Jev scores for those same rows. The generated input file excludes Jev predictions. Compare those counts with [the paired Lev trials](label-results.json). No API call is needed to verify the archived counts.

The helper pins the exact upstream files by SHA-256 and rejects changes. It checks split order and label alignment. It draws 250 items per dataset using seed 20261216 and shuffles them together. Eligible rows have valid gold and both Jev prediction indices. These are the upstream classifier's predictions for bare and enriched labels. By default Lev receives only the question, text and bare label options. The reconstructed JSON used here has SHA-256 `998d95fa7b1232c4649f511e5e58ce5c1156f93a44b4ee85e3bca39f6edd3000`.

For live runs keep both environment settings and append `--live` to the benchmark command. A historical 100-item batch once exceeded 90 seconds. Lev now allows 180 seconds for this size.

To reproduce the paired comparison, save the [pinned upstream descriptions.py](https://raw.githubusercontent.com/zhlei07/open-system-one/c0217891a36e3d468a7a8feb409fc1f90ae2f92d/descriptions.py) in `local/osb/`. The helper verifies its checksum and reads the data without executing the file.

```sh
python benchmarks/sample.py local/osb local/osb/descriptions.py
LUNA_MAX_WORKERS=10 LUNA_SERVICE_TIER=standard npm run benchmark -- local/osb/enriched.json
```

For live runs use `--live --by-question` after each JSON path, following the trial order above. This prints the questions as group names, so use it only with questions you are comfortable logging.
