import test from "node:test";
import assert from "node:assert/strict";
import { invoke } from "./operation-helper.mjs";

import { prepare } from "../src/operation-dedupe.mjs";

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
