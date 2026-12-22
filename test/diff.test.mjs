import test from "node:test";
import assert from "node:assert/strict";
import { invoke, rejectOversized } from "./operation-helper.mjs";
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

test("diff checks every encoded ID before dispatch without multiplying the longest one", t => {
  const rows = side => Array.from({ length: 2000 }, (_, i) =>
    ({ id: side + String(i).padStart(127, "界"), text: "x" }));
  const before = rows("a"), after = rows("b");
  after[0] = { id: before[0].id, text: "changed" };
  rejectOversized(t, "semantic_diff", { before, after });
  const compact = after.map((row, i) => i ? { id: String(i), text: "x" } : row);
  compact[1].id = "😀".repeat(128);
  const r = invoke(t, "semantic_diff", { before: before.slice(0, 1), after: compact });
  assert.equal(r.structuredContent.changes.length, 2000);
  assert.equal(r.structuredContent.changes[0].change, "meaning_changed");
  assert.equal(r.stderr.match(/"input_tokens":/g).length, 1);
});

test("local diffs accept empty inputs, validate IDs by code point and report the source index", t => {
  const result = invoke(t, "semantic_diff", { before: [], after: [] }, "lifecycle");
  assert.deepEqual(result.structuredContent.changes, []);
  const item = { id: "😀".repeat(128), text: "x" };
  assert.equal(prepare({ before: [item], after: [item] }).items.length, 0);
  assert.throws(() => prepare({ before: [], after: [item, item] }), /after item 1/);
  assert.throws(() => prepare({ before: [item], after: [{ ...item, text:"x".repeat(32768) }] }),
    /before item 0 .*encoded pair/);
});
