import { work } from "./command-jobs.mjs";
import { commandContext } from "./commands.mjs";
import { finishMeter } from "./meter.mjs";
import { close } from "./engine.mjs";

try {
  await work(process.argv[2],process.argv[3],commandContext("pipeline","job"));
} finally {
  close();
  finishMeter();
}
