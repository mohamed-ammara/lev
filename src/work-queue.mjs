import { track } from "./stats.mjs";
import { limitWorkers } from "./budget.mjs";
import { EncodedInputError } from "./limits.mjs";

const profiles = { standard: 10, sustained: 16, fast: 20, turbo: 30, maximum: 50 };

export function workerLimit(value = "standard") {
  if (typeof value === "string" && Object.hasOwn(profiles, value))
    return profiles[value];
  if (
    typeof value === "string" &&
    /^[1-9][0-9]?$/.test(value) &&
    Number(value) <= 50
  )
    return Number(value);
  throw Error(
    "Set LUNA_MAX_WORKERS to an integer from 1 to 50 or standard, sustained, fast, turbo, maximum.",
  );
}

const MAX_BATCH = 500;

export function planBatch(size, limit = profiles.standard) {
  if (!Number.isSafeInteger(size) || size < 1)
    throw Error("Invalid item count");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50)
    throw Error("Invalid worker count");
  const target = Math.min(limit, Math.ceil(size / 25));
  const waves = Math.ceil(size / (target * MAX_BATCH));
  const batchSize = Math.ceil(size / (target * waves));
  // Rounding can leave a slot unused. Byte limits may split jobs further.
  return { count: Math.min(target, Math.ceil(size / batchSize)), batchSize };
}

// Budget the encoded text and distinct enums before allocating a full schema.
export function splitJobs(items, batchSize, balanced = false, split) {
  const jobs = [];
  let group = [],
    sets = new Set(),
    bytes = 0,
    enums = 0,
    labelBytes = 0;
  let target = batchSize;
  function flush() {
    if (group.length) jobs.push(group);
    group = [];
    sets = new Set();
    bytes = enums = labelBytes = 0;
  }
  for (const [index, item] of items.entries()) {
    const signature = JSON.stringify(item.choices);
    const size =
      Buffer.byteLength(JSON.stringify([item.question, item.text])) + 128;
    const labels = Buffer.byteLength(signature);
    if (size + labels > 131072 || labels > 15000)
      throw new EncodedInputError(index, split);
    const extra = !sets.has(signature);
    if (
      group.length >= target ||
      bytes + size + (extra ? labels : 0) > 131072 ||
      (extra &&
        (enums + item.choices.length > 1000 || labelBytes + labels > 15000))
    )
      flush();
    if (!group.length && balanced) {
      const remaining = items.length - index;
      target = Math.ceil(remaining / Math.ceil(remaining / batchSize));
    }
    if (!sets.has(signature)) {
      sets.add(signature);
      enums += item.choices.length;
      labelBytes += labels;
      bytes += labels;
    }
    bytes += size;
    group.push(item);
  }
  flush();
  return jobs;
}

// Large label sets produced the longest turns in mixed workloads.
// Keep capacity for binary tasks, which also had occasional long turns.
export function adaptiveWeight({ choices, schema }) {
  if (schema) return 1;
  if (choices.length >= 32) return 2;
  return choices.length === 2 ? 1.25 : 1;
}

export function planJobs(items, limit, itemWeight = adaptiveWeight) {
  const { batchSize } = planBatch(items.length, limit);
  // Validate in input order, preserving the caller's error indices. Keep the
  // original plan if byte or enum budgets already required extra batches.
  const direct = splitJobs(items, batchSize, true);
  if (direct.length < 2 || direct.length !== Math.ceil(items.length / batchSize))
    return direct;

  const tasks = new Map();
  for (const [index, item] of items.entries()) {
    const key = JSON.stringify([item.question, item.choices]);
    if (!tasks.has(key)) {
      if (tasks.size === direct.length) return direct;
      tasks.set(key, { indices: [], count: 1 });
    }
    tasks.get(key).indices.push(index);
  }
  if (tasks.size === 1) return direct;

  // Keep the same number of batches. Guarantee every group stays within the
  // per-batch size ceiling before distributing spare slots by weighted cost.
  const groups = [...tasks.values()];
  const maxSize = Math.min(MAX_BATCH, 2 * batchSize);
  let assigned = 0;
  for (const group of groups) {
    const item = items[group.indices[0]];
    group.count = Math.max(1, Math.ceil(group.indices.length / maxSize));
    group.cost = group.indices.length * (itemWeight ? itemWeight(item) : 1);
    assigned += group.count;
  }
  if (assigned > direct.length) return direct;
  for (let i = assigned; i < direct.length; i++) {
    const largest = groups.reduce((a, b) =>
      a.cost * b.count >= b.cost * a.count ? a : b,
    );
    largest.count++;
  }
  const grouped = [];
  const positions = [];
  for (const { indices, count } of groups) {
    const size = Math.ceil(indices.length / count);
    if (size > MAX_BATCH || size > 2 * batchSize) return direct;
    for (let i = 0; i < count; i++) {
      const start = Math.floor((i * indices.length) / count);
      const end = Math.floor(((i + 1) * indices.length) / count);
      const job = indices.slice(start, end).map((index) => items[index]);
      if (splitJobs(job, size).length !== 1) return direct;
      grouped.push(job);
    }
    positions.push(...indices);
  }
  grouped.positions = positions;
  return grouped;
}

export function adaptiveBulk(items, workers, options = {}) {
  return runJobs(planJobs(items, workers.length), workers, options);
}

// Each slot owns one persistent Codex app-server with one active turn at a time.
export async function schedule(jobs, execute, rounds = false, count = 4) {
  if (!Number.isInteger(count) || count < 1)
    throw Error("Invalid worker count");
  const results = new Array(jobs.length);
  // Larger choice sets tend to take longer. Give them the first worker
  // slots when all homogeneous groups can run concurrently. Preserve the
  // original batch indices for results, progress accounting and diagnostics.
  const order = jobs.positions && jobs.length <= count
    ? jobs.map((_, i) => i).sort((a, b) => jobs[b][0].choices.length - jobs[a][0].choices.length)
    : undefined;
  let next = 0;
  let failure;
  function checkFailure() {
    if (failure) throw failure;
  }
  async function consume(slot, limit) {
    while (!failure && next < limit) {
      const position = next++;
      const index = order ? order[position] : position;
      try {
        results[index] = await execute(jobs[index], slot, index, checkFailure);
      } catch (error) {
        failure ??= error;
      }
    }
  }
  // Drain outstanding turns on error before allowing another MCP call.
  while (next < jobs.length) {
    const limit = rounds ? Math.min(next + count, jobs.length) : jobs.length;
    await Promise.all(
      Array.from({ length: count }, (_, slot) => consume(slot, limit)),
    );
    if (failure) throw failure;
  }
  return results;
}

export async function bulk(items, workers, options = {}) {
  const { batchSize = 25, balanced = false } = options;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH)
    throw Error("Invalid batch size");
  return runJobs(splitJobs(items, batchSize, balanced), workers, options);
}

export async function runJobs(jobs, workers, options = {}) {
  return track(options, tracked => executeJobs(jobs, workers, tracked));
}

export async function executeJobs(
  jobs,
  workers,
  { rounds = false, record, config, signal, progress, onFailure, onUsage, beforeBatch } = {},
  call = { retryAvailable: true },
) {
  // An exact semantic diff can be resolved locally without any worker turns.
  if (!jobs.length) return [];
  const total = jobs.reduce((n, group) => n + group.length, 0);
  if (config?.budget) workers = limitWorkers(workers, config.budget);
  let completed = 0;
  const start = performance.now();
  const blocks = await schedule(
    jobs,
    async (group, slot, index, checkFailure) => {
      const began = performance.now();
      let usage, raw, deadline;
      for (let number = 1; ; number++) {
        if (beforeBatch) {
          await beforeBatch(checkFailure);
          // A sibling may have failed while this slot was waiting for resume.
          checkFailure();
        }
        signal?.throwIfAborted();
        const attempt = { phase: "startup", deadline };
        usage = undefined;
        try {
          raw = await workers[slot].run(
            group,
            (info) => {
              usage = info;
            },
            config,
            signal,
            attempt,
          );
          break;
        } catch (error) {
          signal?.throwIfAborted();
          const now = performance.now();
          deadline = attempt.deadline;
          const retry =
            call.retryAvailable && attempt.retryable === true && now < deadline;
          call.retryAvailable = false;
          onFailure?.(error, {
            batch: index + 1,
            worker: slot + 1,
            attempt: number,
            phase: attempt.phase,
            elapsed_ms: Math.round(now - began),
            retry,
          });
          if (!retry) throw error;
        } finally {
          // A turn may have incurred usage even when its answer was rejected.
          if (usage || raw !== undefined || ["turn", "decode"].includes(attempt.phase))
            onUsage?.(usage);
        }
      }
      signal?.throwIfAborted();
      const labels = JSON.parse(raw);
      if (
        !Array.isArray(labels) ||
        labels.length !== group.length ||
        group.some((item, i) => item.accepts
          ? !item.accepts(labels[i])
          : !item.choices.includes(labels[i]))
      )
        throw Error("Invalid batch answer");
      completed += group.length;
      await progress?.(completed, total);
      record?.({
        size: group.length,
        index,
        slot,
        start: began - start,
        end: performance.now() - start,
        usage,
      });
      return labels;
    },
    rounds,
    Math.min(jobs.length, workers.length),
  );
  const labels = blocks.flat();
  if (!jobs.positions) return labels;
  const ordered = new Array(total);
  for (const [i, index] of jobs.positions.entries()) ordered[index] = labels[i];
  return ordered;
}
