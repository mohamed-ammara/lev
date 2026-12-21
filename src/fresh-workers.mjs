import { createWorker } from "./engine.mjs";
import { runJobs } from "./work-queue.mjs";

// Use fresh, uncached workers for operations requiring independent model turns
// or non-label responses. The server serializes calls, including this one.
export async function freshJobs(jobs, pool, options) {
  const workers = Array.from({ length: Math.min(pool.length, jobs.length) }, createWorker);
  const close = () => workers.forEach(worker => worker.close());
  options.signal.addEventListener("abort", close, { once: true });
  try {
    return await runJobs(jobs, workers, options);
  } finally {
    options.signal.removeEventListener("abort", close);
    close();
  }
}
