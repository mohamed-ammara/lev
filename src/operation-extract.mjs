import { define, fields, object, texts, checkTexts } from "./operation.mjs";
import { splitJobs } from "./work-queue.mjs";
import { freshJobs } from "./fresh-workers.mjs";

const types = ["string", "number", "boolean"].flatMap(type => [type, type + "|null"]);
// A control character expands to six bytes in JSON and seven in its text
// copy. This also bounds every finite number, boolean and null.
export const largestField = "\u0001".repeat(512);
export const definition = define("batch_extract",
  "Extract flat typed records from source texts. Use nullable field types for missing facts. No arbitrary JSON Schema.",
  object({ items: texts(250), schema: {
    type: "object", minProperties: 1, maxProperties: 16,
    additionalProperties: { type: "string", enum: types },
  } }), "records", { type: "object", additionalProperties: {
    type: ["string", "number", "boolean", "null"],
  } });

function valid(value, type) {
  if (value === null) return type.endsWith("|null");
  if (typeof value !== type.split("|")[0]) return false;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "string") return value.isWellFormed() && value.length <= 512;
  return true;
}

export function prepare(args) {
  fields(args, ["items", "schema"]);
  checkTexts(args.items, 250);
  const { items, schema } = args;
  if (!schema || typeof schema !== "object" || Array.isArray(schema))
    throw Error("Expected a field schema");
  const entries = Object.entries(schema);
  if (!entries.length || entries.length > 16 || items.length * entries.length > 250)
    throw Error("Expected 1 to 16 fields and at most 250 extracted values");
  for (const [name, type] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name) ||
        ["constructor", "prototype"].includes(name) || !types.includes(type))
      throw Error("Invalid extraction field name or type");
  }
  const accepts = row => row && typeof row === "object" && !Array.isArray(row) &&
    Object.keys(row).length === entries.length &&
    entries.every(([name, type]) => Object.hasOwn(row, name) && valid(row[name], type));
  const question = JSON.stringify(schema);
  return {
    key: "records",
    replyBound: {
      count: items.length,
      largest: Object.fromEntries(entries.map(([name]) => [name, largestField])),
    },
    // Use the schema signature for the scheduler's encoded input accounting.
    items: items.map(text => ({ question, text, choices: [question], schema, accepts })),
    split: rows => splitJobs(rows, 10),
    execute: freshJobs,
    finish: rows => rows,
  };
}
