import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { isolated } from "./helpers.mjs";
import { cachedWorker } from "../src/result-cache.mjs";

test("only fully cached batches report known zero usage", async t => {
  const { HOME } = isolated(t);
  const turns = [], usage = [];
  const worker = cachedWorker({
    async run(items) {
      turns.push(items.map(item => item.text));
      // Simulate a live turn with no telemetry.
      return JSON.stringify(items.map(item => item.choices[0]));
    },
  }, join(HOME, "cache"));
  const call = (...texts) => worker.run(texts.map(text => ({
    question: "Relevant?", choices: ["yes", "no"], text,
  })), info => usage.push(info), { home: HOME });
  await call("one", "one");
  await call("one", "two", "two");
  assert.deepEqual(usage, []);
  assert.equal(await call("two", "one", "two"), '["yes","yes","yes"]');
  assert.deepEqual(turns, [["one"], ["two"]]);
  assert.deepEqual(usage, [
    { cacheOnly: true, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 },
  ]);
});

test("partial hits and duplicate misses report the number of items sent", async t => {
  const { HOME } = isolated(t);
  const sizes = [];
  const worker = cachedWorker({
    async run(items, meter) {
      meter({ inputTokens: 19, cachedInputTokens: 0, outputTokens: 3 });
      return JSON.stringify(items.map(item => item.choices[0]));
    },
  }, join(HOME, "cache"));
  const call = (...texts) => worker.run(texts.map(text => ({
    question: "Relevant?", choices: ["yes", "no"], text,
  })), info => sizes.push(info.liveItems), { home: HOME });
  await call("one");
  await call("one", "two", "three", "two");
  assert.deepEqual(sizes, [1, 2]);
});

test("cache rejects ambiguous paths before starting workers", () => {
  const paths = ["relative", "x\0y"];
  if (process.platform === "win32") paths.push("C:cache", "/cache", "\\cache");
  for (const path of paths)
    assert.throws(() => cachedWorker({}, path), /absolute local path/);
});

test("sharded multi-entry buckets retain colliding prefixes without self-eviction", async t => {
  const { HOME } = isolated(t);
  const { cacheKey } = await import("../src/result-cache.mjs");
  const config = { home: HOME };
  // Find two distinct texts sharing the same 16-bit prefix (first 4 hex chars).
  const seen = new Map();
  let pair;
  for (let i = 0; !pair; i++) {
    const text = "item-" + i;
    const prefix = cacheKey({ question: "Q?", choices: ["yes", "no"], text }, config).slice(0, 4);
    if (seen.has(prefix)) pair = [seen.get(prefix), text];
    else seen.set(prefix, text);
  }
  let turns = 0;
  const worker = cachedWorker({
    async run(items) {
      turns++;
      return JSON.stringify(items.map((item, i) => item.choices[i % 2]));
    },
  }, join(HOME, "cache"));
  const mk = text => ({ question: "Q?", choices: ["yes", "no"], text });
  assert.equal(await worker.run(pair.map(mk), undefined, config), '["yes","no"]');
  assert.equal(await worker.run(pair.map(mk), undefined, config), '["yes","no"]');
  assert.equal(turns, 1);
});
