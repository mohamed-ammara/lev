// Injected only in child processes started by the offline test suite.
import { workers } from "../src/engine.mjs";
for (const worker of workers) {
  worker.run = async (items) => {
    if (items.length > 500) throw Error("Oversized request");
    return JSON.stringify(items.map(({ choices }) => choices[0]));
  };
}
