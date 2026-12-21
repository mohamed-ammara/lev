import test from "node:test";
import assert from "node:assert/strict";
import { invoke } from "./operation-helper.mjs";
import { prepare } from "../src/operation-diff.mjs";

test("stable IDs align reordered records and only edited pairs use inference", t => {
  const a = {id:"a",text:"A"}, b = {id:"b",text:"B"}, c = {id:"c",text:"C"};
  const args = {before:[a,b],after:[c,a]};
  const r = invoke(t,"semantic_diff",args);
  assert.deepEqual(r.structuredContent.changes.map(row => row.change),["unchanged","removed","added"]);
  assert.equal(r.stderr,"");
  const p = prepare({before:[b,a],after:[a,{...b,text:"Bee"}]});
  assert.equal(p.items.length,1);
  assert.equal(p.finish(["reworded"])[0].change,"reworded");
  assert.throws(() => prepare({before:[a,a],after:[]}));
});
