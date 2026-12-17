import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean);
const decoder = new TextDecoder("utf-8", { fatal: true });
for (const file of files) {
  if (
    !/\.(md|json|mjs|svg|py|yml)$|^(\.gitignore|\.gitattributes|LICENSE)$/.test(
      file,
    )
  )
    continue;
  try {
    if (decoder.decode(readFileSync(file)).includes("\uFFFD")) throw Error();
  } catch {
    throw Error("Invalid UTF-8 or replacement character in " + file);
  }
}
const manifest = JSON.parse(readFileSync("benchmarks/provenance.json"));
const digest = createHash("sha256")
  .update(
    readFileSync("benchmarks/mixed.json", "utf8").replaceAll("\r\n", "\n"),
  )
  .digest("hex");
if (digest !== manifest.workloads["mixed.json"])
  throw Error("Mixed benchmark hash changed");
console.log("Verified release text and synthetic workload");
import assert from "node:assert/strict";
for (const [workload, policy, batches, workers] of [
  ["documents", "before", 5, 1],
  ["documents", "after", 5, 5],
  ["mixed", "before", 4, 4],
  ["mixed", "after", 4, 4],
  ["edge", "before", 11, 10],
  ["edge", "after", 20, 10],
]) {
  const plan = JSON.parse(
    execFileSync(
      process.execPath,
      ["benchmarks/scheduler.mjs", workload, policy],
      { encoding: "utf8" },
    ),
  );
  assert.deepEqual(
    [plan.batches, plan.workers],
    [batches, workers],
    workload + " " + policy,
  );
}
const report = JSON.parse(
  execFileSync(
    process.execPath,
    [process.env.npm_execpath, "pack", "--dry-run", "--json"],
    { encoding: "utf8" },
  ),
);
// npm versions return either an array or an object keyed by package name.
const packs = Object.values(report);
assert.equal(packs.length, 1);
const [pack] = packs;
const expected = [
  "LICENSE",
  "README.md",
  "package.json",
  "luna.mjs",
  "assets/icon.svg",
  "assets/wordmark.svg",
  ...files.filter((f) => /^src\/[^/]+\.mjs$/.test(f)),
];
assert.deepEqual(pack.files.map((f) => f.path).sort(), expected.sort());
assert.ok(expected.includes(JSON.parse(readFileSync("package.json")).bin.lev));
console.log("Verified six scheduler plans and package contents");
