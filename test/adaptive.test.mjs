import test from "node:test";
import assert from "node:assert/strict";
import { resolve, prepare } from "../src/operation-adaptive.mjs";
import { invoke, rejectOversized, traceCalls } from "./operation-helper.mjs";
test("only uncertain rows are reviewed and disagreement abstains", async t => {
  const args = { question:"Positive?", items:["a","b","c"] };
  const answers = [["yes","__review__","__review__"],["yes","no"],["no","no"]];
  const sizes = [];
  const result = await resolve(prepare(args).items,args.question,["yes","no"], rows => {
    sizes.push(rows.length);
    return { labels:answers.shift() };
  });
  assert.deepEqual(sizes,[3,2,2]);
  assert.deepEqual(result.map(r => r.label),["yes",null,"no"]);
  assert.equal(invoke(t,"batch_adaptive",args).structuredContent.results[0].judgments,1);
});

test("adaptive bounds include escaped labels, metadata and both reply representations", t => {
  for (const label of ["界".repeat(110), "\u0001".repeat(48)])
    rejectOversized(t, "batch_adaptive", {
      question: "?", items: Array(3000).fill("x"), choices: ["a", label],
    });
  const args = { question: "?", items: ["x"] };
  assert.throws(() => prepare({ ...args, choices: ["a", "__review__"] }), /Reserve/);
  assert.throws(() => prepare({ ...args, choices: Array.from({ length: 100 }, (_, i) => String(i)) }), /Reserve/);
});

test("adaptive reviews bypass cache and share one call budget", t => {
  const args = { question: "?", items: ["uncertain", "clear", "uncertain"] };
  const { sizes, results, stats } = traceCalls(t, [
    ["batch_adaptive", args], ["batch_adaptive", { ...args, budget: { max_tokens: 44 } }],
  ]);
  assert.deepEqual(sizes, [3, 2, 2, 3, 2]);
  assert.deepEqual(results[0].structuredContent.results, [
    { label: null, escalated: true, judgments: 3 },
    { label: "yes", escalated: false, judgments: 1 },
    { label: null, escalated: true, judgments: 3 },
  ]);
  assert.match(results[1].content[0].text, /Token budget reached/);
  assert.deepEqual(stats.map(row => row.completed_items), [7, 5]);
});
