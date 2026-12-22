import { runJobs } from "./work-queue.mjs";

// Each batch already gets an ephemeral thread. Bypass the label cache for
// this call only, keeping the same worker slots, budgets and cancellation.
export function freshJobs(jobs, pool, options) {
  return runJobs(jobs, pool, {
    ...options, config: { ...options.config, bypassCache: true },
  });
}
