import { freshJobs } from "./fresh-workers.mjs";
import { planJobs } from "./work-queue.mjs";

// Carry a single call's remaining time and token threshold across model passes.
export function passes(pool, options) {
  const begin = performance.now();
  const budget = options.config.budget;
  let spent = 0, unknown = false;
  return async (rows, split) => {
    options.signal.throwIfAborted();
    const remaining = { ...budget };
    if (budget?.max_duration_seconds) {
      remaining.max_duration_seconds -= (performance.now() - begin) / 1000;
      if (remaining.max_duration_seconds <= 0) throw Error("Duration budget reached");
    }
    if (budget?.max_tokens) {
      if (unknown) throw Error("Cannot continue without token usage");
      remaining.max_tokens -= spent;
      if (remaining.max_tokens <= 0) throw Error("Token budget reached");
    }
    const jobs = split ? split(rows) : planJobs(rows, pool.length);
    const start = performance.now();
    let tokens = 0, measured = true;
    const labels = await freshJobs(jobs, pool, {
      ...options, progress: undefined,
      config: budget ? { ...options.config, budget: remaining } : options.config,
      record(result) {
        if (result.usage) tokens += result.usage.inputTokens + result.usage.outputTokens;
        else measured = false;
        options.record?.(result);
      },
    });
    spent += tokens;
    unknown ||= !measured;
    return { labels, tokens: measured ? tokens : null, elapsed_ms: Math.round(performance.now() - start) };
  };
}
