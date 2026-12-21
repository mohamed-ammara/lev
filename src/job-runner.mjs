import { work } from "./command-jobs.mjs";
import { settings, requireCleanProfile } from "./config.mjs";
import { workerLimit } from "./work-queue.mjs";
import { close } from "./engine.mjs";

try {
  await work(process.argv[2],process.argv[3],{
    get config() { requireCleanProfile(); return settings(); },
    get limit() { return workerLimit(process.env.LUNA_MAX_WORKERS); },
  });
} finally {
  close();
}
