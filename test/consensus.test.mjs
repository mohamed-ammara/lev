import test from "node:test";
import assert from "node:assert/strict";
import { invoke, rejectOversized, traceCalls } from "./operation-helper.mjs";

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

test("consensus rejects oversized results including agreement and vote metadata", t => {
  for (const label of ["x".repeat(170), "\u0001".repeat(27)])
    rejectOversized(t, "batch_consensus", {
      items: Array(5000).fill("x"), question: "?", choices: ["short", label], votes: 2,
    });
});

test("votes reuse one worker, ignore cached labels and share a single budget", t => {
  const judge = ["judge", { question: "?", text: "x" }];
  const vote = { question: "?", items: ["x"], votes: 2 };
  const { results, sizes, stats } = traceCalls(t, [
    judge, ["batch_consensus", vote], ["judge", { question: "?", text: "y" }],
    ["batch_consensus", { ...vote, budget: { max_tokens: 22 } }], judge,
  ]);
  assert.deepEqual(sizes, [1, 1, 1, 1, 1]);
  assert.deepEqual(results[1].structuredContent.results, [{ label: "yes", votes: 2, agreement: 1 }]);
  assert.match(results[3].content[0].text, /Token budget reached/);
  assert.equal(results[4].structuredContent.label, "yes");
  assert.deepEqual(stats.map(row => row.completed_items), [1, 2, 1, 1, 1]);
  assert.deepEqual(stats.map(row => row.input_tokens + row.output_tokens), [22, 44, 22, 22, 0]);
});
