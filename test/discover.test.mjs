import test from "node:test";
import assert from "node:assert/strict";
import { prepare, discover } from "../src/operation-discover.mjs";
import { invoke, traceCalls } from "./operation-helper.mjs";
import { checkOperationOutput } from "../src/limits.mjs";
test("theme discovery samples the corpus and keeps all input positions",async () => {
  const items = Array.from({length:40},(_,i) => "row"+i);
  const seed = prepare({items});
  const sample = JSON.parse(seed.items[0].text);
  assert.equal(sample.length,32);
  assert.equal(sample.at(-1),"row39");
  let n = 0;
  const result = await discover(seed,items,"Themes?",async rows => {
    if (!n++) return {labels:[{topic0:"Login",topic1:" login ",topic2:null}]};
    assert.deepEqual(rows[0].choices,["login","Other"]);
    return {labels:rows.map((_,i) => i ? "login" : "Other")};
  });
  assert.equal(result[0].indices.length,39);
  assert.deepEqual(result[1].indices,[0]);
  assert.throws(() => prepare({items,max_categories:13}));
});

test("discovery checks every assignment before generation and rechecks the actual themes", t => {
  const args = { question: "?", items: ["normal", "secret" + "\u0001".repeat(25000)] };
  const rejected = invoke(t, "batch_discover", args, "lifecycle");
  assert.equal(rejected.content[0].text, "Item 1 exceeds the encoded text or choice budget");
  const near = { ...args, items: ["normal", "\u0001".repeat(21810)] };
  const generated = invoke(t, "batch_discover", near, "long-theme");
  assert.equal(generated.content[0].text, rejected.content[0].text);
  assert.equal(generated.stderr.match(/"input_tokens":/g).length, 1);
  assert.doesNotThrow(() => checkOperationOutput(prepare({ items: Array(10000).fill(""), max_categories: 12 })));
});

test("discovery shares the pool, usage and budget across generation and assignment", t => {
  const args = { items: ["fee", "fee"] };
  const judge = ["judge", { question: "?", text: "fee" }];
  const { sizes, results, stats } = traceCalls(t, [
    judge, ["batch_discover", args], ["batch_discover", { ...args, budget: { max_tokens: 22 } }], judge,
  ]);
  assert.deepEqual(sizes, [1, 1, 2, 1]);
  assert.deepEqual(results[1].structuredContent.categories, [{ theme: "Billing", indices: [0, 1] }]);
  assert.match(results[2].content[0].text, /Token budget reached/);
  assert.deepEqual(stats.map(row => row.completed_items), [1, 3, 1, 1]);
  assert.deepEqual(stats.map(row => row.failed_calls), [0, 0, 1, 0]);
  assert.match(invoke(t, "batch_discover", args, "no-themes").content[0].text, /Invalid batch answer/);
  const limited = invoke(t, "batch_discover", { ...args, budget: { max_tokens: 100 } }, "no-meter");
  assert.match(limited.content[0].text, /Cannot continue without token usage/);
});
