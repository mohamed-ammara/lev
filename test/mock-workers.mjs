// Injected only in child processes started by the offline test suite.
import { workerLimit } from "../src/work-queue.mjs";
import { workerPool } from "../src/engine.mjs";
for (const worker of workerPool(workerLimit(process.env.LUNA_MAX_WORKERS))) {
  worker.run = async (items) => {
    if (items.length > 500) throw Error("Oversized request");
    return JSON.stringify(items.map(({ choices }) => choices[0]));
  };
}
