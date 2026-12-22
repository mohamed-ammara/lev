import test from "node:test";
import assert from "node:assert/strict";
import { invoke, traceCalls } from "./operation-helper.mjs";
import { checkOperationOutput } from "../src/limits.mjs";

import { prepare } from "../src/operation-extract.mjs";
import { batchFormat } from "../src/batch-format.mjs";

const args = { schema: { company: "string", salary: "number|null", remote: "boolean" },
  items: ["Acme is remote.", "Acme is remote."] };
const record = { company: "Acme", salary: null, remote: true };

test("typed model responses are validated and returned in request order", t => {
  const r = invoke(t, "batch_extract", args, "extract");
  assert.deepEqual(r.structuredContent.records, [record, record]);
  const { decode } = batchFormat(prepare(args).items);
  assert.throws(() => decode([JSON.stringify({ r0: record, r1: record })]));
  const second = { ...record, salary: 5 };
  assert.deepEqual(JSON.parse(decode(JSON.stringify({ r1: second, r0: record }))), [record, second]);
  for (const bad of [null, {}, { ...record, extra: false }, { ...record, remote: null },
    { ...record, salary: "5" }, { ...record, company: "a".repeat(513) }])
    assert.throws(() => decode(JSON.stringify({ r0: record, r1: bad })));
  assert.throws(() => decode(JSON.stringify({ r0: record, r1: record }).replace('"salary"', '"salary":0,"salary"')));
  for (const schema of [{}, { value: "object" }, { constructor: "string" }])
    assert.throws(() => prepare({ ...args, schema }));
});

test("extraction fits maximum escaped strings and bypasses the warm label cache", t => {
  checkOperationOutput(prepare({ schema: { ["x".repeat(40)]: "string" }, items: Array(250).fill("x") }));
  const judge = ["judge", { question: "?", text: "x" }];
  const extract = ["batch_extract", args];
  const { results, sizes, stats } = traceCalls(t, [judge, extract, extract, judge]);
  assert.deepEqual(sizes, [1, 2, 2]);
  for (const i of [1, 2]) assert.deepEqual(results[i].structuredContent.records, [record, record]);
  assert.deepEqual(stats.map(row => row.completed_items), [1, 2, 2, 1]);
  assert.deepEqual(stats.map(row => row.input_tokens + row.output_tokens), [22, 22, 22, 0]);
});

test("extraction respects token budgets across ten-row blocks", t => {
  const r = invoke(t, "batch_extract", {
    ...args, items: Array(11).fill("x"), budget: { max_tokens: 22 },
  }, "extract");
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /Token budget reached/);
  assert.equal(r.stderr.match(/"input_tokens":/g).length, 1);
});
