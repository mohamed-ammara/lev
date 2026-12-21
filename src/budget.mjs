const limits = {
  max_tokens: Number.MAX_SAFE_INTEGER,
  max_duration_seconds: 86400,
  max_workers: 50,
};
export const budgetSchema = {
  type: "object", additionalProperties: false, minProperties: 1,
  description: "Per-call limits. Token limits serialize batches and stop new turns after reported input plus output reaches the threshold. A final turn can exceed it.",
  properties: Object.fromEntries(Object.entries(limits).map(([key, maximum]) =>
    [key, { type: "integer", minimum: 1, maximum }])),
};

export function validateBudget(value) {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      !Object.keys(value).length || Object.entries(value).some(([key, n]) =>
        !Object.hasOwn(limits, key) || !Number.isSafeInteger(n) || n < 1 || n > limits[key]))
    throw Error("Invalid budget. Use positive integer max_tokens, max_duration_seconds or max_workers within limits.");
  return value;
}

export function limitWorkers(pool, budget) {
  const { max_tokens, max_workers = pool.length, max_duration_seconds } = budget;
  const deadline = max_duration_seconds ? performance.now() + max_duration_seconds * 1000 : Infinity;
  let used = 0, incomplete = false;
  // Codex reports token counts after completion. Keep at most one unknown
  // turn in flight when enforcing a token threshold.
  return pool.slice(0, max_tokens ? 1 : max_workers).map(worker => ({
    async run(items, meter, config, parent, attempt) {
      if (incomplete) throw Error("Cannot continue without token usage");
      if (max_tokens !== undefined && used >= max_tokens) throw Error("Token budget reached");
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw Error("Duration budget reached");
      const controller = new AbortController();
      const combined = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
      const timer = Number.isFinite(remaining) ? setTimeout(() => {
        controller.abort();
        worker.close();
      }, Math.ceil(remaining)) : undefined;
      let measured = false;
      try {
        const raw = await worker.run(items, info => {
          measured = true;
          used += info.inputTokens + info.outputTokens;
          meter(info);
        }, config, combined, attempt);
        if (max_tokens && !measured) incomplete = true;
        return raw;
      } finally {
        clearTimeout(timer);
        if (controller.signal.aborted || performance.now() >= deadline) {
          attempt.retryable = false;
          throw Error("Duration budget reached");
        }
      }
    },
  }));
}
