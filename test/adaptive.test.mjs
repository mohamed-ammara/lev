import test from "node:test";
import assert from "node:assert/strict";
import { resolve, prepare } from "../src/operation-adaptive.mjs";
import { invoke } from "./operation-helper.mjs";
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
