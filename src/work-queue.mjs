const profiles = { standard: 10, fast: 20, turbo: 30, maximum: 50 };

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
    "Set LUNA_MAX_WORKERS to an integer from 1 to 50 or standard, fast, turbo, maximum.",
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
export function splitJobs(items, batchSize, balanced = false) {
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
      throw Error(
        "Item " + index + " exceeds the encoded text or choice budget",
      );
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

export function planJobs(items, limit) {
  const { batchSize } = planBatch(items.length, limit);
  return splitJobs(items, batchSize, true);
}

export function adaptiveBulk(items, workers, options = {}) {
  return runJobs(planJobs(items, workers.length), workers, options);
}

// Each slot owns one persistent Codex app-server with one active turn at a time.
export async function schedule(jobs, execute, rounds = false, count = 4) {
  if (!Number.isInteger(count) || count < 1)
    throw Error("Invalid worker count");
  const results = new Array(jobs.length);
  let next = 0;
  let failure;
  async function consume(slot, limit) {
    while (!failure && next < limit) {
      const index = next++;
      try {
        results[index] = await execute(jobs[index], slot, index);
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

export async function runJobs(
  jobs,
  workers,
  { rounds = false, record, config, signal, progress } = {},
) {
  const total = jobs.reduce((n, group) => n + group.length, 0);
  let completed = 0;
  const start = performance.now();
  const blocks = await schedule(
    jobs,
    async (group, slot, index) => {
      signal?.throwIfAborted();
      const began = performance.now();
      let usage;
      const raw = await workers[slot].run(
        group,
        (info) => {
          usage = info;
        },
        config,
        signal,
      );
      signal?.throwIfAborted();
      const labels = JSON.parse(raw);
      if (
        !Array.isArray(labels) ||
        labels.length !== group.length ||
        group.some((item, i) => !item.choices.includes(labels[i]))
      )
        throw Error("Invalid batch answer");
      completed += group.length;
      await progress?.(completed, total);
      record?.({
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
  return blocks.flat();
}
