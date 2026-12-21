import test from "node:test";
import assert from "node:assert/strict";
import { invoke } from "./operation-helper.mjs";

import { prepare } from "../src/operation-extract.mjs";
import { batchFormat } from "../src/batch-format.mjs";

const args = { schema: { company: "string", salary: "number|null", remote: "boolean" },
  items: ["Acme is remote.", "Acme is remote."] };
const record = { company: "Acme", salary: null, remote: true };

test("typed model responses are validated and returned in request order", t => {
  const r = invoke(t, "batch_extract", args, "extract");
  assert.deepEqual(r.structuredContent.records, [record, record]);
  const { decode } = batchFormat(prepare(args).items);
  const second = { ...record, salary: 5 };
  assert.deepEqual(JSON.parse(decode(JSON.stringify({ r1: second, r0: record }))), [record, second]);
  for (const bad of [null, {}, { ...record, extra: false }, { ...record, remote: null },
    { ...record, salary: "5" }, { ...record, company: "a".repeat(513) }])
    assert.throws(() => decode(JSON.stringify({ r0: record, r1: bad })));
  assert.throws(() => decode(JSON.stringify({ r0: record, r1: record }).replace('"salary"', '"salary":0,"salary"')));
  for (const schema of [{}, { value: "object" }, { constructor: "string" }])
    assert.throws(() => prepare({ ...args, schema }));
});
