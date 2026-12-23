import { limitWorkers } from "./budget.mjs";
import { track } from "./stats.mjs";
import { executeJobs, planJobs } from "./work-queue.mjs";

// The first pass was planned at admission. Later passes depend on its answers.
// Keep one deadline, token counter, recovery allowance and history entry.
export function passes(operation) {
  return (initial, pool, options) => track(options, async tracked => {
    const { budget, ...settings } = tracked.config;
    const config = { ...settings, bypassCache: true };
    const workers = budget ? limitWorkers(pool, budget) : pool;
    const call = { retryAvailable: true };
    let completed = 0;
    const limit = Math.min(pool.length, budget?.max_workers ?? pool.length);
    return operation(async rows => {
      tracked.signal?.throwIfAborted();
      const jobs = initial ?? planJobs(rows, limit);
      initial = undefined;
      const start = performance.now();
      let tokens = 0, measured = true;
      const labels = await executeJobs(jobs, workers, {
        ...tracked, config,
        // The final number of judgments is unknown until the last pass.
        progress: n => tracked.progress?.(completed + n),
        onUsage(usage) {
          if (usage) tokens += usage.inputTokens + usage.outputTokens;
          else measured = false;
          tracked.onUsage?.(usage);
        },
      }, call);
      completed += labels.length;
      return { labels, tokens: measured ? tokens : null, elapsed_ms: Math.round(performance.now() - start) };
    });
  });
}
