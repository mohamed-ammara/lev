# Evaluating Lev

When comparing versions, run `lev doctor` and keep the profile, worker limit, service tier and input the same. Global Codex instructions can change token counts and labels.

## v1.10.0 public sample reproduction

On December 23, 2026, a fresh Google Colab CPU runtime (AMD EPYC 7B12, eight logical CPUs, 50.99 GiB RAM) [rebuilt the public sample](#rebuilding-the-public-sample) from the 12 pinned source files. All checksums matched. The 1,000 rows matched the original file byte for byte. Re-scoring the archived Jev predictions gave 788 correct with bare labels and 794 with descriptions. The comparisons below use bare labels. We verified all 30 encoded worker requests and label ordering offline across Colab, Windows and Linux under WSL 2.

We ran four [alternating pairs](#paired-regression-checks) in each environment. The live Colab run used a second VM with the same CPU and memory configuration. Windows and Fedora under WSL 2 shared a Ryzen 5 5600U host. Windows had 12 logical CPUs and Fedora used CPU affinity 0–7. Each pair compared v1.10.0 (`7eec2ab`) with `64f78b1` plus the pre-submission connection recovery change. Each call used Node 24.24.0, Codex 0.180.0, Luna Low on Standard, 30 workers, a fresh server and a ten-second gap between calls. Throughput uses the median tool-call duration after discovery.

| Environment | Build | Correct per 1,000 in pair order | Seconds in pair order | Accuracy | Items/s | Tokens/item |
| --- | --- | --- | --- | ---: | ---: | ---: |
| Colab | v1.10.0 | 806 / 808 / 802 / 802 | 11.5191 / 14.2641 / 20.3127 / 12.4616 | 80.450% | 74.83 | 54.386 |
| Colab | Recovery | 803 / 803 / 806 / 807 | 12.5609 / 18.8008 / 12.1466 / 19.2303 | 80.475% | 63.77 | 54.641 |
| Windows | v1.10.0 | 806 / 803 / 805 / 800 | 15.6673 / 14.3014 / 17.0511 / 16.7967 | 80.350% | 61.61 | 54.314 |
| Windows | Recovery | 809 / 806 / 804 / 806 | 13.9740 / 16.0676 / 16.6371 / 13.7230 | 80.625% | 66.57 | 54.591 |
| WSL 2 | v1.10.0 | 804 / 806 / 805 / 801 | 16.1436 / 18.4242 / 17.9763 / 16.2090 | 80.400% | 58.50 | 54.346 |
| WSL 2 | Recovery | 806 / 810 / 799 / 802 | 18.3152 / 17.9325 / 19.1633 / 15.7075 | 80.425% | 55.18 | 54.379 |

**Colab throughput needs review.** The recovery build scored one more correct answer out of 4,000. Its median-based throughput fell 14.78%. Two of four pairs exceeded the 10% slowdown tolerance, short of the three needed to flag a repeated regression. Dividing total items by the sum of call times gives 68.31 items/s for the control and 63.76 for recovery. Windows and WSL passed the paired checks.

The first WSL attempt at pair four produced 806 correct for the candidate in 13.93 seconds. The control timed out after 97.31 seconds with 29 of 30 batches metered. We excluded both calls and repeated the pair in the same order. All 720 batches in the table reported usage. Each call used 47,903 input tokens. None of the scored calls triggered recovery, so these measurements cannot attribute timing differences to the retry path.

### Colab throughput follow-up

We repeated the public comparison on three fresh Colab CPU VMs with the same 30 workers, Standard tier, ten-second pauses and 1,000 rows per call. Each row below covers four pairs. A is v1.10.0 and B is the recovery build. The traced run recorded worker event times. The other runs used the normal server.

| Study | Order | Accuracy A → B | Items/s A → B | Throughput change | Checks flagged |
| --- | --- | ---: | ---: | ---: | --- |
| Original | AB BA AB BA | 80.450% → 80.475% | 74.83 → 63.77 | −14.78% | Throughput review |
| Traced | AB BA AB BA | 80.800% → 80.650% | 74.99 → 66.48 | −11.34% | Throughput and Banking77 review |
| Reversed | BA AB BA AB | 80.850% → 80.500% | 68.15 → 77.19 | +13.26% | Emotion regression |
| Position-balanced | AB BA BA AB | 80.450% → 80.700% | 85.17 → 67.94 | −20.24% | Throughput review |

Calls 3, 5 and 7 were the three slowest in every study. The second call finished sooner in 14 of 16 pairs. Both builds occupied slow positions. The [runner](#paired-regression-checks) now mirrors the second four-call block to spread repeated delays across builds. The final study still exceeded the 10% throughput tolerance in two pairs and overall. Its aggregate rates, using all elapsed tool-call time, were 74.22 and 63.65 items/s.

All 240 traced batches had matching worker requests between builds and a single submission each. Banking77 finished last in all eight traced calls. For those final workers the median time to submission was 1.81 seconds for each build. The median wait from submission to first assistant message rose from 7.99 to 9.45 seconds. The trace cannot separate network, service and model time. The timing difference remains unresolved. A separate development test with smaller batches for large choice sets lost 2.6 percentage points on Banking77 and reduced throughput by 14.11%, so we kept the existing scheduler.

### Spacing Colab trials

In a separate traced comparison we changed the pauses between trials to 10, 10, 20, 20, 10, 10 and 20 seconds. Twice, three 30-worker calls started within 52.2 seconds. The third call in each burst waited a median of 8.41 and 8.50 seconds across workers from submission to first assistant message. The other six calls waited 0.99–1.05 seconds. Both builds experienced the delay. These observations support a spacing effect without establishing a specific service limit.

We then used `--min-start-interval 32` with the same ten-second minimum pause, both build orders and no tracing. Both comparisons passed the [paired checks](#paired-regression-checks). Each ran four pairs on a fresh VM using the same builds, 30 workers and 1,000 public rows. A is v1.10.0 and B is recovery.

| Order | Accuracy A → B | Items/s A → B | Throughput change | Call time range | Wall rate, both builds |
| --- | ---: | ---: | ---: | ---: | ---: |
| AB BA BA AB | 80.975% → 80.975% | 83.98 → 75.91 | −9.62% | 11.22–13.84 s | 33.05 items/s |
| BA AB AB BA | 80.550% → 80.650% | 83.31 → 80.59 | −3.27% | 11.65–13.15 s | 33.26 items/s |

Across the four earlier studies 12 of 32 calls exceeded 15 seconds. None of the 16 spaced calls did. The sample standard deviation of tool-call time fell from 3.45 to 0.74 seconds. Recovery still finished later in seven of eight spaced pairs. Pooled median-based throughput was 4.67% lower for recovery. No retry occurred. Spacing changes the measurement conditions and adds idle time. We made no change to production scheduling. A separate four-call check at 20 workers with the original pauses ranged from 10.22 to 17.94 seconds.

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

## Finding commonly confused labels

Use a labeled development sample to find errors before choosing a new question. This command sends one live call and consumes account usage.

```sh
python benchmarks/measure.py local/development.json --live --confusions
```

The `confusions` array groups rows with the same question and ordered choices. Each group identifies its first dataset row (`first_row`), total items and correct count. The `errors` array lists wrong answers in descending order of frequency. All indices start at zero. For choices `["billing", "shipping"]`, an entry of `{"expected": 1, "predicted": 0, "count": 7}` means Lev classified seven shipping examples as billing. Use `["yes", "no"]` for rows without explicit choices.

Each group's `by_choice` array gives the choice `index` and three counts for each observed label. For recall, divide `correct` by `expected`. For precision, divide `correct` by `predicted`. A zero denominator means the corresponding rate is undefined. Labels that were neither expected nor predicted are omitted. Sum the counts before computing rates across samples with the same choices.

Counts are computed locally after the timed call. The report omits question text, examples and label names. Small groups can still reveal individual outcomes to someone with the dataset. Keep results local. The option requires a single call and cannot be combined with `--calls` greater than one.

Review the most frequent mistakes on development data. If two labels overlap, explain the distinction in the question, keeping the choices fixed. Freeze the wording before comparing both questions on separate examples. Check each group's accuracy, token totals and elapsed time.

### Banking77 and Emotion template comparison

On 23 December 2026 we ran three sets of 1,000 previously unused texts on Windows with Node 24.24.0, Codex 0.180.0, Luna Low on Standard and 16 workers. Each set had 250 rows per task. We tested the original questions, the previous Emotion question with the original Banking77 question, and the [two new templates](../docs/template.md#banking77-and-emotion-examples). We changed only the question strings. The model never received expected labels. The templates reflect the datasets' labeling conventions.

| Questions | Overall | Banking77 | Emotion | Love recall | Love precision | Tokens/item | Items/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original | 79.93% | 75.87% | 62.00% | 21/58 | 21/64 | 49.18 | 66.49 |
| Previous | 82.13% | 76.00% | 71.47% | 30/58 | 30/60 | 49.88 | 46.79 |
| Templates | 83.13% | 79.60% | 71.60% | 38/58 | 38/71 | 50.59 | 44.98 |

Compared with the previous questions, the templates corrected 46 Banking77 errors and introduced 19. Confusing card arrival with a delivery estimate fell from nine cases to zero. Three cancellation requests were newly classified as reversed payments. Love recall improved on two of three sets, with eight additional true positives and three additional false positives overall. Only 58 examples carried the love label.

Each template call averaged 50.10–51.20 tokens per item, counting input and output with cached input counted once. The 54-token target applies to this mixed workload. Other worker counts, text lengths and task proportions can change usage. Throughput divides judgments by the sum of call durations after discovery. Each call started a fresh server. The measured 3.9% slowdown versus the previous questions is based on only three calls per condition. All 144 batches reported usage without a recorded failure.

We checked love recall on 2,000 additional Emotion texts. The template identified 99 of 168 love examples, up from 61. Precision rose from 43.0% to 50.5% and Emotion accuracy rose from 67.55% to 69.35%. Usage rose from 42.13 to 43.24 tokens per item. The two template calls took 24.14 and 9.71 seconds versus 9.53 and 10.68 seconds previously. Local tests overlapped this supplemental run, so these timings are unsuitable for estimating a speed change. All 64 batches reported usage.

To rebuild the inputs offline, use the [pinned source files](#rebuilding-the-public-sample), Python 3.11+ and PyArrow. The [sample builder](template_samples.py) excludes the full evaluation pool and two earlier development samples by normalized text. It draws without replacement from the source training files, checks the three baseline hashes and writes nine mixed and four Emotion-only files to a new directory. No model fitting took place.

```sh
python benchmarks/template_samples.py local/osb local/template-samples
```

For a live check, set `LUNA_MAX_WORKERS=16` and run the following command from the repository root. Each invocation consumes account usage.

```sh
python benchmarks/measure.py local/template-samples/1-templates.json --live --confusions
```

The trial order was `base → previous → templates` for set 1, `previous → templates → base` for set 2 and `templates → base → previous` for set 3, with approximately 32 seconds between starts. For the supplemental check we ran `previous → templates` on `emotion1` and reversed that order on `emotion2`. Match the group using `first_row` in the corresponding input file. Love has index 2 in the six-choice group.

### Phase 7.4 · Compact choice formats

The [experimental formatter](choice-ids.mjs) changes how a worker receives texts and returns answers for batches that share a question and an ordered choice list. The MCP response still contains the original labels. Singletons, mixed batches and extraction use the production formatter. The experiment stays outside the package and leaves the default unchanged.

The development screen used one separate 1,000-text sample. Returning integer IDs under individual text keys (`keyed`) used 48.95 tokens per item and scored 82.8%. Grouping eight texts under one key (`ids8`) used 35.24 tokens and scored 82.5%. We took two four-text formats forward to measure how much of the saving came from grouping alone. Both require an array of the exact length for each key, including the final partial group. The decoder rejects malformed replies but cannot detect a model that swaps two valid answers within an array.

We reused the [three template samples](#banking77-and-emotion-template-comparison) on 23 December 2026. Each build saw the same 3,000 texts, 750 per task. We verified request hashes and kept expected labels out of the model input. Windows, Node 24.24.0, Codex 0.180.0, Luna Low on Standard and 16 workers matched the template study. The control was a fresh run of `0ef6322`.

| Format | Overall | Banking77 | Emotion | Love recall | Input/item | Output/item | Total/item | Items/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Default | 83.03% | 80.53% | 70.67% | 39/58 | 43.98 | 6.91 | 50.89 | 45.03 |
| Labels in groups of four (`labels4`) | 82.30% | 75.73% | 72.00% | 42/58 | 35.41 | 5.81 | 41.22 | 51.25 |
| IDs in groups of four (`ids4`) | 82.27% | 77.33% | 68.27% | 41/58 | 33.12 | 4.36 | 37.48 | 29.23 |

Neither format met all three targets of at least 83% accuracy, fewer than 48 tokens per item and at least 10% higher throughput than the control. Grouping full labels saved 19.0% of tokens and increased throughput by 13.8%, but cost 36 correct Banking77 answers. IDs saved 26.4% of tokens. They corrected 107 errors and introduced 130, with net gains on SST-2 (+6) and AG News (+13) and losses on Emotion (−18) and Banking77 (−24).

For sets 1, 2 and 3, call times in seconds were 22.73 / 21.51 / 22.37 for the control, 20.06 / 17.78 / 20.69 for grouped labels and 17.88 / 17.72 / 67.02 for grouped IDs. The slow ID call completed with valid answers and full token metering. We retained it in the totals. The measurements do not establish the cause of the delay.

We ran one fresh server per call, with about 32 seconds between starts. The order was default → IDs → labels, IDs → labels → default, then labels → default → IDs. All 144 validation batches reported usage. Tokens include input and output, counting cached input once. Throughput divides total items by summed call time, excluding pauses. Three calls per build do not establish sustained speed.

To prepare a disposable candidate, first [rebuild the samples](#banking77-and-emotion-template-comparison). Choose a new directory under an existing parent. The following commands build the candidate and check the request offline.

```sh
node benchmarks/prepare-choice-ids.mjs ids4 local/ids4
python benchmarks/compare.py local/template-samples/1-templates.json --baseline . --candidate local/ids4 --workers 16 --min-start-interval 32
```

The other modes are `legacy`, `labels4`, `keyed`, `ids8`, [`adaptive4`](#adaptive-formatting-on-fresh-samples), [`adaptive4w`](#weighted-four-item-adaptive-formatting) and [`adaptive`](#adaptive-throughput-follow-up). Add `--live` to the Python command for a [paired comparison](#paired-regression-checks) that consumes account usage. It runs four pairs on the specified sample by default. The study above rotated three builds across three samples.

### Adaptive formatting on fresh samples

The original adaptive experiment (now `adaptive4`) uses four-text blocks of integer IDs only when every text in a batch shares a question and an ordered list of exactly two or four choices. All other batches keep the original format. The rule uses only the shared batch structure and choice count.

On 23 December 2026 we tested the rule against `0ef6322` on four new samples of 1,000 distinct texts each. Each sample had 250 examples per task with the same questions as the template study. Each build saw the same texts in the same order. Offline replay verified that 32 of 64 worker batches used ID blocks and the other 32 retained identical instructions, inputs and schemas. In a separate offline check, the decoder restored all 4,000 supplied labels in their original order.

| Format | Correct | Accuracy | Input/item | Output/item | Total/item | Items/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Default | 3,282 | 82.05% | 43.96 | 6.41 | 50.37 | 51.10 |
| Adaptive | 3,302 | 82.55% | 38.93 | 6.22 | 45.15 | 45.73 |

| Task | Default | Adaptive | Corrected | Newly wrong |
| --- | ---: | ---: | ---: | ---: |
| SST-2 | 917/1,000 | 927/1,000 | 31 | 21 |
| AG News | 880/1,000 | 887/1,000 | 29 | 22 |
| Emotion | 692/1,000 | 685/1,000 | 15 | 22 |
| Banking77 | 793/1,000 | 803/1,000 | 32 | 22 |
| All tasks | 3,282/4,000 | 3,302/4,000 | 107 | 87 |

Adaptive formatting saved 20,870 tokens (10.4%) across 4,000 texts. Every sample came in below 48 tokens per item. Shorter inputs accounted for 20,133 of the tokens saved. SST-2 and AG News gained 17 correct answers together. The remaining three came from tasks whose format stayed identical. Love recall within Emotion was 34/64 versus 36/64 for the default. Differences on unchanged tasks show how much the model can vary between calls.

The observed overall gain was 0.50 percentage points. An approximate 95% interval from paired per-text correctness differences spans −0.18 to +1.18 points. It ignores correlation within batches and variation between runs. Throughput fell 10.5% overall, with adaptive faster on two samples and slower on two. The candidate missed both the 83% accuracy target and the 10% speedup target and remains benchmark-only.

We ran the default first on samples 1 and 4 and adaptive first on samples 2 and 3. All 128 batches reported usage without failures. Each call used a fresh server on Windows, Node 24.24.0, Codex 0.180.0, 16 workers and Luna Low on Standard with at least 32 seconds between starts. Tokens count input and output, including cached input once. Throughput divides all 4,000 judgments by the sum of timed calls for each build. Four pairs give limited evidence about sustained speed.

To reproduce the inputs, use the [pinned sources](#rebuilding-the-public-sample) and Python 3.11+ with PyArrow. The sample builder excludes the evaluation pool, both earlier development samples and all five template validation samples. It verifies hashes for all four new files. These commands build the candidate and check the first pair offline.

```sh
python benchmarks/template_samples.py local/osb local/adaptive-samples --adaptive
node benchmarks/prepare-choice-ids.mjs adaptive4 local/adaptive
python benchmarks/compare.py local/adaptive-samples/1-adaptive.json --baseline . --candidate local/adaptive --workers 16 --min-start-interval 32
```

For the same eight live calls, set `LUNA_MAX_WORKERS=16` and `LUNA_REQUIRE_CLEAN_PROFILE=1` and run [measure.py](measure.py) with `--live --confusions` once per sample from each build's directory, in the order above. Use absolute paths for the script and data. This consumes account usage. Use each group’s `first_row` to look up its choice count in the corresponding input file. Group order varies by sample.

### Adaptive throughput follow-up

We traced worker timings on two earlier samples. On set 4, the last worker handled the same 63 Banking77 texts in both builds. It finished at 22.72 seconds with the default and 22.44 with the original adaptive format. The adaptive worker submitted its turn at 1.78 seconds, began its answer at 14.97 and finished at 22.44. The earlier 10.5% slowdown did not repeat on this pair. The traces locate the wait but cannot separate model, service and network delays.

The revised `adaptive` mode keeps the worker count fixed. It weights groups with 32 or more choices at 2, binary groups at 1.25 and other groups at 1. For the balanced mixed workload this assigns 4 workers to SST-2, 3 to AG News, 3 to Emotion and 6 to Banking77. The largest Banking77 batch drops from 63 to 42 texts. Two- and four-choice tasks now use blocks of up to eight integer IDs to offset the extra copies of the Banking77 choices and question. The other tasks still return exact labels. The weights are experimental and the only large choice set in this study had 77 labels.

We used three new 1,000-text samples for validation. Each had 250 examples per task. Each build received the same three MCP requests, with expected labels kept local. Runs used fresh servers on Windows, 16 workers, Luna Low on Standard and starts at least 32 seconds apart. The order was original adaptive → revised adaptive → default, then revised adaptive → default → original adaptive, then default → original adaptive → revised adaptive. The validation calls ran without timing instrumentation.

| Format | Accuracy | Banking77 | Emotion | Love recall | Tokens/item | Items/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Default | 82.80% | 602/750 | 543/750 | 38/61 | 50.65 | 41.92 |
| Original adaptive | 82.50% | 599/750 | 540/750 | 38/61 | 44.71 | 43.82 |
| Revised adaptive | 82.47% | 590/750 | 551/750 | 36/61 | 45.04 | 56.31 |

| Format | Set 1 (s) | Set 2 (s) | Set 3 (s) | Total (s) | Input/item | Output/item |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Default | 23.23 | 25.51 | 22.82 | 71.56 | 43.59 | 7.05 |
| Original adaptive | 23.64 | 22.43 | 22.39 | 68.46 | 38.56 | 6.16 |
| Revised adaptive | 17.83 | 17.29 | 18.16 | 53.28 | 39.02 | 6.01 |

The revised mode was fastest on all three samples. It improved pooled throughput by 28.5% over the original adaptive mode and 34.3% over the default. It used 0.33 more tokens per text than the original adaptive build, retaining 94.5% of its savings. It saved 16,819 tokens (11.1%) against the default. All 144 validation batches reported usage without failures.

The revised mode scored 2,474 correct against 2,475 for the original adaptive mode and 2,484 for the default. Relative to the original adaptive mode, it gained 11 correct Emotion and three SST-2 answers but lost nine Banking77 and six AG News answers. Love recall fell by two examples. The revised mode met the speed and token targets but missed 83% accuracy, so the change remains in the benchmark candidate.

Throughput uses total judgments divided by summed call duration, excluding pauses. Inputs include cached tokens once. Three calls per build cannot establish sustained performance. The production default still uses equal weights and full labels.

To reproduce the offline plans, start from the [pinned sources](#rebuilding-the-public-sample) and use new output directories. The sample builder excludes the previous adaptive sets and verifies the three new hashes.

```sh
python benchmarks/template_samples.py local/osb local/throughput --throughput
node benchmarks/prepare-choice-ids.mjs adaptive4 local/original-adaptive
node benchmarks/prepare-choice-ids.mjs adaptive local/revised-adaptive
python benchmarks/compare.py local/throughput/1-throughput.json --baseline local/original-adaptive --candidate local/revised-adaptive --workers 16 --min-start-interval 32
```

For live measurements, use the [single-call procedure](#adaptive-formatting-on-fresh-samples) from each build directory with the order above. The default is the repository root. These nine calls consume account usage.

### Weighted four-item adaptive formatting

A follow-up analysis showed that eight-item ID blocks (`adaptive`) caused most of the remaining accuracy gap against the legacy format on SST-2 and AG News, while four-item ID blocks (`adaptive4`) preserved accuracy on both tasks. Combining four-item integer ID blocks for shared two- and four-choice batches with weighted worker allocation (`adaptive4w`) met all three Phase 7.4 targets and is now Lev's production default.

On 23 December 2026 we evaluated `legacy` (pre-Phase 7.4 default), `adaptive` (eight-item blocks + weighted workers) and `adaptive4w` (four-item blocks + weighted workers) on three new 1,000-text mixed samples (250 per task, excluding all prior studies). Offline replay confirmed that `adaptive4w` and `adaptive` differed only on the 21 two- and four-choice batches and kept all 27 Emotion and Banking77 batches identical. Each call used a fresh server on Windows, Node 24.24.0, Codex 0.180.0, Luna Low on Standard, 16 workers and starts at least 32 seconds apart. One earlier attempt at set 1 `adaptive` failed on a single batch (`Codex request failed`, 15/16 metered batches) and was excluded from the totals below. All nine scored calls (144/144 metered batches) completed without failures.

| Configuration | Accuracy | SST-2 | AG News | Emotion | Love recall | Banking77 | Input/item | Output/item | Total/item | Items/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Legacy default | 83.27% (2,498) | 697 | 659 | 539 | 39/59 | 603/750 | 43.83 | 7.10 | 50.93 | 42.51 |
| `adaptive` (8-item + weighted) | 82.87% (2,486) | 685 | 652 | 533 | 39/59 | 616/750 | 39.26 | 6.12 | 45.38 | 48.73 |
| **`adaptive4w` (4-item + weighted)** | **83.63% (2,509)** | **695** | **668** | **533** | **39/59** | **613/750** | **40.25** | **6.95** | **47.20** | **49.57** |

Against the legacy default, `adaptive4w` improved accuracy by +0.37 percentage points (95% paired CI −0.53 to +1.26 points), saved 11,175 tokens (−7.3%, all three sets below 48 tokens/item) and increased pooled throughput by +16.6% (median +25.2%, 54.86 vs 43.82 items/s). Against `adaptive`, reducing block width from eight to four recovered +16 on AG News (95% CI +0.49 to +3.78 points, exact McNemar p = 0.0166) and +10 on SST-2 while keeping Emotion tied (533 vs 533) and Banking77 within three answers (613 vs 616).

To reproduce the offline plans, start from the [pinned sources](#rebuilding-the-public-sample) and use new output directories.

```sh
python benchmarks/template_samples.py local/osb local/adaptive4w-samples --adaptive4w
node benchmarks/prepare-choice-ids.mjs legacy local/legacy
python benchmarks/compare.py local/adaptive4w-samples/1-adaptive4w.json --baseline local/legacy --candidate . --workers 16 --min-start-interval 32
```

## Sustained throughput on one server

Add `--calls N` to send the same public sample 1–100 times in sequence. Each call consumes account usage. For example, this command sends 6,000 judgments when the dataset contains 1,000 rows.

```sh
LUNA_MAX_WORKERS=30 python benchmarks/measure.py local/public.json --live --calls 6
```

Use a dedicated run window without other traffic on the account. The runner initializes one Lev server, selects Standard, disables Lev's disk cache and usage history, and lets the server reuse its worker pool. It sends the next request after checking the previous answer, without a deliberate pause. Only the JSON-RPC ID changes. Service-side caching can still occur. Repeated scores measure consistency on the same examples.

For two or more calls the report includes the following fields.

- `call_results` gives the start offset, duration and correct count of each completed call. The first call includes worker startup. Discovery, the initial idle sample and final memory check fall outside the measured interval.
- `latency` reports the median, maximum and sample standard deviation in seconds across all calls, including the first. `slowest_call` is the one-based position of the first maximum. An incomplete run leaves this summary null.
- `sustained_items_per_second` divides all judgments by elapsed time from the first request to the last response. `warm_items_per_second` excludes the first call and measures from its response to the final response. Both rates include inter-call gaps.
- `distinct_codex_processes` counts different Codex process IDs observed across samples. `observed_codex_processes` is the largest simultaneous count. Short-lived processes can escape sampling. Neither count proves that every worker was reused.
- Token counts and expected batches cover the full sequence. The per-call deadline resets with each request. On failure the run stops and keeps completed timings. Errors or incomplete metering suppress aggregate rates and return a nonzero exit status.

Keep these results separate from paired benchmarks, which start fresh servers and report throughput from median call duration.

### Back-to-back worker limits

On 23 December 2026 we ran six consecutive calls per setting on the [public sample](#rebuilding-the-public-sample). Each call scored the same 1,000 examples. We used Lev v1.11.0, Node 24.24.0, Codex 0.180.0, Luna Low on Standard and high-memory Colab CPU VMs with eight logical CPUs. The 30- and 16-worker series used separate servers on the same VM, with a cooldown between series. The 20-worker series used a fresh VM. There were no intentional gaps within a series.

| Workers | Median call | Worst call | Sample SD | Sustained items/s | Accuracy | Tokens/item |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 30 | 12.58 s | 30.75 s | 7.80 s | 62.02 | 80.40% | 54.25 |
| 16 | 16.02 s | 19.80 s | 3.02 s | 61.68 | 80.10% | 49.84 |
| 20 | 15.76 s | 20.09 s | 3.33 s | 65.37 | 80.43% | 51.47 |

We traced 396 worker turns. All reported usage and none retried. At each limit we verified that worker requests repeated across all six calls. Changing the limit also changes batch sizes and grouping, which can affect cost and accuracy. Six calls per limit cannot establish a universal best setting.

At 30 workers, the fourth call submitted all turns within 0.52 s. The median time from submission to the first assistant message increased from 1.58 s on call two to 19.04 s on call four. The last worker on call four waited 26.88 s for that first message, then finished in another 3.52 s. The fourth-call median wait was 8.60 s at 20 workers and 3.35 s at 16. The delay arose after submission. These timings cannot distinguish a provider queue, model processing and network latency.

The last worker to finish in each of the 18 traced calls handled a Banking77 batch with 77 choices. At 30 workers, these batches contained 31 or 32 examples. At both 14 and 16 workers they contained 62 or 63. Lower limits can increase typical latency as workers generate longer answers.

We also tested two candidate limits for the new `sustained` preset over ten consecutive calls each. Each run used the working tree on a fresh VM without worker timing hooks.

| Workers | Median call | Worst call | Sample SD | Sustained items/s | Accuracy | Tokens/item |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 16 | 18.33 s | 25.80 s | 3.43 s | 53.00 | 80.43% | 50.01 |
| 14 | 18.33 s | 55.42 s | 12.32 s | 47.58 | 80.40% | 49.66 |

At 16 workers the fourth and eighth calls took 25.80 s and 22.85 s. At 14 workers the fifth call took 55.42 s. We observed 15 distinct Codex processes in that run, with at most 14 at once. We cannot tell when the process changed or whether it contributed to that delay. All 300 batches in these two runs reported usage without a recorded failure.

For repeated calls on this workload, try `LUNA_MAX_WORKERS=sustained` (16). This cap reduced variation in the six-call comparison and had the shorter worst call in the ten-call comparison. It does not guarantee a latency bound. Try `fast` (20) for throughput. We only tested 20 over six calls. Service load, caching and run order can affect these results.

See the [per-call results in execution order](colab-sustained.json). To reproduce the runs, use the numeric worker limits above and set `--calls` to 6 or 10. The first three series include diagnostic timings from local writes of `turn/start` to the first assistant message event. The benchmark command measures overall call latency without those hooks.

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


## Paired regression checks

On pull requests the Ubuntu Node 24 job runs [check-plans.mjs](check-plans.mjs) against the PR base. It uses fake workers on 50 mixed and 1,000 grouped rows. It checks row coverage, questions, choices and returned label order. More batches or over 5% growth in combined instruction, input and schema bytes fails the job. Other payload changes produce a warning. Encoded bytes are a proxy for request size. This check has no Codex credentials and cannot measure live accuracy, tokens or latency.

For a live comparison, use two **trusted** Lev source trees with compatible benchmark planners. Both trees execute local code even during planning. Keep unreviewed PR code away from your signed-in profile. Run these commands from the candidate checkout, replacing `../lev-base` with the baseline path. The Python runner requires Python 3.11+ and psutil. See [rebuilding the public sample](#rebuilding-the-public-sample) for the dataset.

```sh
node benchmarks/check-plans.mjs ../lev-base
python benchmarks/compare.py local/public.json --baseline ../lev-base
```

The second command plans both requests offline. It checks row order, the exact MCP request and local answers. Reports use hashes and group numbers in order of first appearance. A group shares one question and one ordered choice list. Only the live command below consumes account usage. The defaults make **eight calls** on the full dataset.

```sh
python benchmarks/compare.py local/public.json --baseline ../lev-base --live > local/comparison.json
```

Each call uses a fresh server, Standard tier, a clean profile, no local result cache or history, and a 30-worker limit. Timing covers the tool call after discovery. Set `--pairs` to an even number of at least two, `--workers` to 1–50 and `--pause` to the minimum seconds after each trial before the next one (default 10). Progress goes to stderr. Save stdout even on failure.

To isolate repeated bursts on Colab, add `--min-start-interval 32` to both the planning and live commands. This spaces the starts of successive trials, counting the previous trial's setup, call, teardown and pause toward the interval. A trial taking 16 seconds including setup and teardown leaves 16 seconds to wait. A 28-second trial still gets the 10-second pause. The default interval is zero for compatibility with earlier runs.

Use `trial_start_seconds` to check actual offsets from the first trial. The per-build throughput check still uses only tool-call time. On completed runs, `elapsed_seconds` and `wall_items_per_second` cover both builds together from the start of the first trial through teardown of the last. These include setup, memory sampling and all intervening delays. Keep timing settings identical across studies when comparing wall rates.

The default four pairs run in the order **AB, BA, BA, AB**, where A is the baseline and B is the candidate. Each build goes first twice and occupies each position in a four-call block once. This balances delays recurring every fourth call. Use multiples of four pairs for full position balance. A final two-pair block still gives each build one first turn.

For an independent check, rerun with `--candidate-first` and save a separate report. This reverses which build starts each pair. All changes still use the original baseline as the denominator. When rescoring archived trials with `compare()`, pass the report's `candidate_first` and `counterbalanced` fields as keyword arguments. Use `False` for absent fields to reproduce the original alternating order.

| Metric | Default tolerance | Override |
| --- | ---: | --- |
| Mean accuracy loss | 0.5 percentage points | `--accuracy-pp` |
| Mean accuracy loss in any group | 1 percentage point | `--group-pp` |
| Throughput loss, items divided by median call time | 10% | `--speed-pct` |
| Increase in mean input or total tokens per item | 5% | `--tokens-pct` |

For each metric, the runner checks whether the aggregate loss exceeds tolerance and whether at least 75% of pairs individually exceed it. A value exactly at tolerance passes. If both conditions hold, the result is `regression`. If only one holds, the result is `review`. The worst result determines the exit code.

| Exit | Meaning |
| ---: | --- |
| 0 | Offline plan succeeded or every live metric passed |
| 1 | Review or regression. Inspect the individual pairs before merging. |
| 2 | Invalid arguments or incomplete comparison. Check errors, usage records and build hashes before repeating. |

These thresholds are review rules. Repeating the same rows does not increase the number of distinct examples. Check independent samples before attributing a difference to the code.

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
