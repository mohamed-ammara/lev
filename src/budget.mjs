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
  // Cold workers share discovery and catalog promises. Mark the entire call
  // expired before aborting either lookup or stopping any active worker.
  const expired = new AbortController();
  const active = new Set();
  let timer;
  function expire() {
    expired.abort();
    for (const close of active) close();
  }
  let used = 0, incomplete = false;
  // Codex reports token counts after completion. Keep at most one unknown
  // turn in flight when enforcing a token threshold.
  return pool.slice(0, max_tokens ? 1 : max_workers).map(worker => ({
    close: () => worker.close?.(),
    async run(items, meter, config, parent, attempt = {}) {
      parent?.throwIfAborted();
      if (incomplete) throw Error("Cannot continue without token usage");
      if (max_tokens !== undefined && used >= max_tokens) throw Error("Token budget reached");
      const remaining = deadline - performance.now();
      if (remaining <= 0 || expired.signal.aborted) throw Error("Duration budget reached");
      const combined = parent ? AbortSignal.any([parent, expired.signal]) : expired.signal;
      const close = () => worker.close?.();
      if (Number.isFinite(remaining)) {
        if (!active.size) timer = setTimeout(expire, Math.ceil(remaining));
        active.add(close);
      }
      let measured = false;
      try {
        const raw = await worker.run(items, info => {
          measured = true;
          used += info.inputTokens + info.outputTokens;
          meter?.(info);
        }, config, combined, attempt);
        parent?.throwIfAborted();
        if (max_tokens && !measured) incomplete = true;
        return raw;
      } catch (error) {
        parent?.throwIfAborted();
        if (expired.signal.aborted) {
          attempt.retryable = false;
          throw Error("Duration budget reached");
        }
        throw error;
      } finally {
        // Never replace an already completed turn or the client's cancellation.
        if (active.delete(close) && !active.size) clearTimeout(timer);
      }
    },
  }));
}
