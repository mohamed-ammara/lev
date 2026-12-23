import test from "node:test";
import assert from "node:assert/strict";
import { prepare, optimize } from "../src/operation-optimize.mjs";
import { invoke, traceCalls } from "./operation-helper.mjs";
const data = s => ["yes","no"].map(expected => ({text:s+expected,expected}));
test("only the best validation prompt sees held-out texts",async () => {
  const args = {question:"Q",choices:["yes","no"],train:data("a"),validation:data("b"),test:data("c")};
  const seed = prepare(args);
  assert.ok(!seed.items[0].text.includes("cyes"));
  const held = [];
  const result = await optimize(seed,args,async rows => {
    if (rows[0].schema) return {labels:[{precise:"Better",contrastive:"Other"}]};
    if (rows[0].text === "cyes") held.push(rows[0].question);
    assert.ok(!Object.hasOwn(rows[0],"expected"));
    return {labels:rows[0].question === "Better" ? ["yes","no"] : ["no","yes"], tokens:50,elapsed_ms:10};
  });
  assert.deepEqual(held,["Better"]);
  assert.equal(result[1].test.accuracy,1);
  assert.equal(result[0].test,null);
  assert.throws(() => prepare({...args,test:args.train}));
});

const args = { question: "Q", choices: ["yes", "no"], train: data("a"), validation: data("b"), test: data("c") };

test("optimization preflights every split with the original task before generation", t => {
  for (const name of ["train", "validation", "test"]) {
    const split = [args[name][0], { text: "secret" + "\u0001".repeat(25000), expected: "no" }];
    const result = invoke(t, "batch_optimize", { ...args, [name]: split }, "lifecycle");
    assert.equal(result.content[0].text, name + " 1 exceeds the encoded text or choice budget");
  }
  const choices = ["yes", "no", ...Array.from({ length: 23 }, (_, i) => i + "界".repeat(250))];
  const result = invoke(t, "batch_optimize", { ...args, choices }, "lifecycle");
  assert.equal(result.content[0].text, "train 0 exceeds the encoded text or choice budget");
});

test("optimization checks generated questions before evaluating any candidate", t => {
  const held = [args.test[0], { text: "secret" + "\u0001".repeat(21800), expected: "no" }];
  const result = invoke(t, "batch_optimize", { ...args, test: held }, "long-prompt");
  assert.equal(result.content[0].text, "test 1 exceeds the encoded text or choice budget");
  assert.equal(result.stderr.match(/"input_tokens":/g).length, 1);
});

test("optimization prefers the original on ties and meters all passes together", t => {
  const { results, sizes, stats } = traceCalls(t, [
    ["batch_optimize", args], ["batch_optimize", { ...args, budget: { max_tokens: 44 } }],
  ]);
  assert.deepEqual(sizes, [1, 2, 2, 2, 2, 1, 2]);
  const trials = results[0].structuredContent.trials;
  assert.deepEqual(trials.map(row => row.selected), [true, false, false]);
  assert.deepEqual(trials.map(row => row.test?.tokens ?? null), [22, null, null]);
  assert.deepEqual(trials.map(row => row.validation.tokens), [22, 22, 22]);
  assert.match(results[1].content[0].text, /Token budget reached/);
  assert.deepEqual(stats.map(row => row.input_tokens + row.output_tokens), [110, 44]);
  const unmetered = invoke(t, "batch_optimize", args, "no-meter");
  assert.equal(unmetered.structuredContent.trials[0].test.tokens, null);
});

test("optimization stratifies the 12-example prompt sample across sorted labels", () => {
  const train = [
    ...Array.from({ length: 15 }, (_, i) => ({ text: "pos-" + i, expected: "yes" })),
    ...Array.from({ length: 15 }, (_, i) => ({ text: "neg-" + i, expected: "no" })),
  ];
  const seed = prepare({ ...args, train });
  const sample = JSON.parse(seed.items[0].text);
  assert.equal(sample.length, 12);
  assert.equal(sample.filter(r => r.expected === "yes").length, 6);
  assert.equal(sample.filter(r => r.expected === "no").length, 6);
});
