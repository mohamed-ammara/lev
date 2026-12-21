import test from "node:test";
import assert from "node:assert/strict";
import { prepare, discover } from "../src/operation-discover.mjs";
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
