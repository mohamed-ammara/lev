// Build a new candidate for compare.py without changing the installed server.
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { modes } from "./choice-ids.mjs";

const [mode, directory, ...extra] = process.argv.slice(2);
if (!modes.includes(mode) || !directory || extra.length) {
  throw Error("Usage: node benchmarks/prepare-choice-ids.mjs " + modes.join("|") + " NEW_DIRECTORY");
}
const root = fileURLToPath(new URL("../", import.meta.url));
const target = resolve(directory);
mkdirSync(target);
mkdirSync(join(target, "src"));
mkdirSync(join(target, "benchmarks"));
for (const file of ["package.json", "benchmarks/run.mjs"])
  copyFileSync(join(root, file), join(target, file));
copyFileSync(join(root, "benchmarks/choice-ids.mjs"), join(target, "src/choice-ids.mjs"));
const weighted = mode === "adaptive" || mode === "adaptive4w";
const originals = new Map([
  ["batch-format.mjs", "original-format.mjs"],
  ["work-queue.mjs", "original-queue.mjs"],
]);
for (const file of readdirSync(join(root, "src"))) {
  if (!file.endsWith(".mjs")) continue;
  const dest = originals.get(file) ?? file;
  copyFileSync(join(root, "src", file), join(target, "src", dest));
}
writeFileSync(join(target, "src/batch-format.mjs"), [
  'import { batchFormat as original } from "./original-format.mjs";',
  'import { choiceFormat } from "./choice-ids.mjs";',
  'export const batchFormat = items => choiceFormat(original(items, { compact: false }), ' + JSON.stringify(mode) + ');',
  "",
].join("\n"));
writeFileSync(join(target, "src/work-queue.mjs"), [
  'export * from "./original-queue.mjs";',
  'import { planJobs as plan, runJobs } from "./original-queue.mjs";',
  ...(weighted
    ? ['import { adaptiveWeight } from "./choice-ids.mjs";', 'const weight = adaptiveWeight;']
    : ['const weight = () => 1;']),
  'export const planJobs = (items, limit, itemWeight = weight) => plan(items, limit, itemWeight);',
  'export const adaptiveBulk = (items, workers, options) =>',
  '  runJobs(planJobs(items, workers.length), workers, options);',
  "",
].join("\n"));
