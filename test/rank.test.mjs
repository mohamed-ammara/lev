import test from "node:test";
import assert from "node:assert/strict";
import { invoke } from "./operation-helper.mjs";

import { prepare } from "../src/operation-rank.mjs";

const args = { question: "Relevance?", items: ["a", "b", "c"], top_k: 2 };
test("ranking defaults to all texts and requires a valid rubric", () => {
  const { items, question } = args;
  assert.deepEqual(prepare({ items, question }).finish(["45", "1", "99"]),
    [{ index: 2, score: 99 }, { index: 0, score: 45 }, { index: 1, score: 1 }]);
  for (const question of [null, "", " ", "x".repeat(4097)])
    assert.throws(() => prepare({ items, question }), /question/);
});
test("ranking selects the best k and breaks ties by original position", t => {
  assert.deepEqual(prepare(args).finish(["2", "87", "87"]),
    [{ index: 1, score: 87 }, { index: 2, score: 87 }]);
  const r = invoke(t, "batch_rank", args);
  assert.deepEqual(r.structuredContent.ranking, [{ index: 0, score: 1 }, { index: 1, score: 1 }]);
  for (const top_k of [0, 4, 1.5, "2"]) assert.throws(() => prepare({ ...args, top_k }));
});
