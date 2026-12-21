import test from "node:test";
import assert from "node:assert/strict";
import { prepare } from "../src/operation-verify.mjs";
import { batchFormat } from "../src/batch-format.mjs";

test("verification checks quotes, labels and UTF-16 offsets", () => {
  const p = prepare({ question:"Due?", items:["😀 Monday","Tuesday","x","missing"] });
  assert.match(batchFormat(p.items).instructions,/verbatim/);
  const rows = p.finish([{ label:"yes", evidence:"Monday" }, {label:"no",evidence:"Today"},
    {label:"other",evidence:"x"}, {label:"no",evidence:null}]);
  assert.deepEqual(rows[0], {label:"yes",evidence:"Monday",start:3,end:9});
  for (const row of rows.slice(1)) assert.equal(row.label,null);
});
