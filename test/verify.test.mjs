import test from "node:test";
import assert from "node:assert/strict";
import { prepare } from "../src/operation-verify.mjs";
import { batchFormat } from "../src/batch-format.mjs";
import { traceCalls } from "./operation-helper.mjs";
import { checkOperationOutput } from "../src/limits.mjs";

test("verification checks quotes, labels and UTF-16 offsets", () => {
  const p = prepare({ question:"Due?", items:["😀 Monday","Tuesday","x","missing"] });
  assert.match(batchFormat(p.items).instructions,/verbatim/);
  const rows = p.finish([{ label:"yes", evidence:"Monday" }, {label:"no",evidence:"Today"},
    {label:"other",evidence:"x"}, {label:"no",evidence:null}]);
  assert.deepEqual(rows[0], {label:"yes",evidence:"Monday",start:3,end:9});
  for (const row of rows.slice(1)) assert.equal(row.label,null);
});

test("MCP verification uses uncached quotes and abstains on invented evidence", t => {
  const args = { question: "Due?", choices: ["due", "unknown"], items: ["😀 Monday", "Tuesday"] };
  const verify = ["batch_verify", args];
  const { results, sizes } = traceCalls(t, [verify, verify]);
  assert.deepEqual(sizes, [2, 2]);
  for (const result of results) assert.deepEqual(result.structuredContent.verdicts, [
    { label: "due", evidence: "Monday", start: 3, end: 9 },
    { label: null, evidence: null, start: null, end: null },
  ]);
  const plan = prepare({ ...args, items: Array(100).fill("x"), choices: ["\u0001".repeat(256), "no"] });
  checkOperationOutput(plan);
  assert.equal(plan.replyBound.count, 100);
  assert.equal(plan.replyBound.largest.end, 65536);
});
