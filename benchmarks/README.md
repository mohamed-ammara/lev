# Evaluating Lev

The benchmark runner accepts a JSON array of classification examples. Each example has the same fields as `judge` plus an `expected` label. Only questions, texts and choices are sent for inference. The runner scores responses locally.

From the repository root, check the example file without sending anything.

```sh
npm run benchmark -- examples/questions.json
```

To run the examples through your current Codex login, add the live flag. This consumes account usage.

```sh
npm run benchmark -- examples/questions.json --live
```

The runner reports accuracy, elapsed time including startup, throughput, and metered tokens. Cached input tokens are a subset of input tokens. Missing or partial usage sets `meteringComplete` to false and totals to null. The three examples are a smoke test. Use a larger labeled sample to measure quality.


## Scheduler comparison

The [raw measurements](scheduler-results.json) cover three pairs of fresh processes on Windows using Node 26.12.1, Codex 0.178.0, Luna Low and standard service. Each run classified the same 20 synthetic 30 KiB reports, with a short result and repetitive padding. Both policies use identical prompts and five batches of four. The old policy chose one worker by item count. The revised policy chooses five after splitting. Timing starts at dispatch and includes worker startup through the final label.

| Policy | Seconds per run | Mean | Correct | Mean input tokens | Output per run |
| --- | --- | ---: | ---: | ---: | ---: |
| Before | 11.84, 12.39, 11.93 | 12.05 | 60/60 | 97,975 | 155 |
| After | 5.12, 6.45, 4.90 | 5.49 | 60/60 | 97,972 | 155 |

Elapsed time fell 54.5% for this workload. Repeated synthetic text tests scheduling and does little to measure reading comprehension. One additional end-to-end run scored 100/100 in 6.23 seconds on mixed examples and 791/1,000 in 19.18 seconds on the public set. The public workload uses ten workers under both policies.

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
npm run benchmark -- local/osb/public.json
```

After verifying the sample hash, the helper prints the archived Jev scores for those same rows. The generated input file excludes Jev predictions. Compare those counts with [the paired Lev trials](label-results.json). No API call is needed to verify the archived counts.

The helper pins the exact upstream files by SHA-256 and rejects changes. It checks split order and label alignment. It draws 250 items per dataset using seed 20261216 and shuffles them together. Eligible rows have valid gold and both Jev prediction indices. These are the upstream classifier's predictions for bare and enriched labels. By default Lev receives only the question, text and bare label options. The reconstructed JSON used here has SHA-256 `998d95fa7b1232c4649f511e5e58ce5c1156f93a44b4ee85e3bca39f6edd3000`.

For live runs set `LUNA_SERVICE_TIER` to `standard` and append `--live` to the benchmark command. A historical 100-item batch once exceeded 90 seconds. Lev now allows 180 seconds for this size.

To reproduce the paired comparison, save the [pinned upstream descriptions.py](https://raw.githubusercontent.com/zhlei07/open-system-one/c0217891a36e3d468a7a8feb409fc1f90ae2f92d/descriptions.py) in `local/osb/`. The helper verifies its checksum and reads the data without executing the file.

```sh
python benchmarks/sample.py local/osb local/osb/descriptions.py
npm run benchmark -- local/osb/enriched.json
```

For live runs use `--live --by-question` after each JSON path, following the trial order above. This prints the questions as group names, so use it only with questions you are comfortable logging.
