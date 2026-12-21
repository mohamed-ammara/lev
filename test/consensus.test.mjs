import test from "node:test";
import assert from "node:assert/strict";
import { invoke } from "./operation-helper.mjs";

import { prepare } from "../src/operation-consensus.mjs";

test("fresh consensus votes preserve input positions and expose ties", t => {
  const args = { question: "Relevant?", items: ["a", "b"], votes: 2 };
  const r = invoke(t, "batch_consensus", args);
  assert.equal(r.stderr.match(/"input_tokens":/g).length, 2);
  assert.deepEqual(r.structuredContent.results, Array(2).fill({ label: "yes", agreement: 1, votes: 2 }));
  assert.deepEqual(prepare(args).finish(["yes", "no", "no", "no"]),
    [{ label: null, agreement: 0.5, votes: 2 }, { label: "no", agreement: 1, votes: 2 }]);
  for (const votes of [1, 10, 2.5]) assert.throws(() => prepare({ ...args, votes }));
  assert.throws(() => prepare({ ...args, items: Array(4000).fill(""), votes: 3 }));
});
