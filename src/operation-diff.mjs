import { define, fields, object, text } from "./operation.mjs";
import { validate } from "./tools.mjs";

const id = { type:"string", minLength:1, maxLength:128 };
const collection = { type:"array", maxItems:2000, items:object({ id, text }) };
const choices = ["meaning_changed","reworded"];
export const definition = define("semantic_diff",
  "Compare before and after collections by stable ID. Report additions, removals, exact matches, paraphrases and changed meanings.",
  object({ before:collection, after:collection }), "changes",
  object({ id, change:{type:"string",enum:["added","removed","unchanged",...choices]} }));

function index(rows) {
  if (!Array.isArray(rows) || rows.length > 2000) throw Error("Expected up to 2000 records");
  const result = new Map();
  for (const row of rows) {
    fields(row,["id","text"]);
    if (typeof row.id !== "string" || !row.id.trim() || !row.id.isWellFormed() ||
        row.id.length > 128 || result.has(row.id)) throw Error("Expected unique valid record IDs");
    validate({question:"Compare",text:row.text});
    result.set(row.id,row.text);
  }
  return result;
}

export function prepare(args) {
  fields(args,["before","after"]);
  const before = index(args.before), after = index(args.after);
  const items = [];
  const changes = Array.from(new Set([...before.keys(),...after.keys()]), id => {
    if (!before.has(id)) return {id,change:"added"};
    if (!after.has(id)) return {id,change:"removed"};
    if (before.get(id) === after.get(id)) return {id,change:"unchanged"};
    items.push(validate({ question:"Does the second version change any material fact, obligation or intent of the first? If equivalent, choose reworded.",
      text:JSON.stringify([before.get(id),after.get(id)]), choices }));
    return {id, position:items.length - 1};
  });
  const plan = { key:"changes", items,
    finish: labels => changes.map(row => row.change ? row : {id:row.id,change:labels[row.position]}) };
  if (!items.length) {
    // The scheduler requires a nonempty plan. Nothing is submitted for exact diffs.
    plan.items = [validate({question:"Compare",text:""})];
    plan.execute = async () => [];
  }
  return plan;
}
