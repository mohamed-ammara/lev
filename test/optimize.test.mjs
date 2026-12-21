import test from "node:test";
import assert from "node:assert/strict";
import { prepare, optimize } from "../src/operation-optimize.mjs";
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
