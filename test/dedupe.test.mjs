import test from "node:test";
import assert from "node:assert/strict";
import { invoke } from "./operation-helper.mjs";

import { prepare } from "../src/operation-dedupe.mjs";

test("custom question, escaped pairs, and exact pair budgets", () => {
  const items = ['a"b', "😀\n", "\\é"];
  const plan = prepare({ items, question: "Same failure?" });
  const pairs = plan.items;
  assert.ok(pairs.every(pair => pair.question === "Same failure?"));
  assert.deepEqual(pairs.map(p => p.text), [[0,1],[0,2],[1,2]].map(([a,b]) =>
    JSON.stringify([items[a],items[b]])));
  assert.equal(plan.expandedBytes, pairs.reduce((n,p) => n + Buffer.byteLength(p.text), 0));
  assert.throws(() => prepare({ items, question: " " }), /blank/);
  assert.equal(prepare({ items: ["", "x".repeat(32761)] }).items[0].text.length, 32768);
  assert.throws(() => prepare({ items: ["", "x".repeat(32762)] }), /Items 0 and 1/);
});

test("pairwise grouping avoids transitive false matches and retains singletons", t => {
  const args = { items: ["a", "b", "c", "d"] };
  const plan = prepare(args);
  assert.equal(plan.items.length, 6);
  assert.deepEqual(plan.finish(["same", "different", "same", "different", "different", "different"]),
    [[0, 1], [2], [3]]);
  assert.deepEqual(invoke(t, "batch_dedupe", args).structuredContent.groups, [[0, 1, 2, 3]]);
  for (const items of [["one"], Array(101).fill(""), Array(100).fill("x".repeat(1200))])
    assert.throws(() => prepare({ items }));
});
