import { define, fields, object, text } from "./operation.mjs";
import { validate } from "./tools.mjs";
import { largestReplyValue } from "./limits.mjs";

const id = { type:"string", minLength:1, maxLength:128 };
const collection = { type:"array", maxItems:2000, items:object({ id, text }) };
const choices = ["meaning_changed","reworded"];
export const definition = define("semantic_diff",
  "Compare before and after collections by stable ID. Report additions, removals, exact matches, paraphrases and changed meanings.",
  object({ before:collection, after:collection }), "changes",
  object({ id, change:{type:"string",enum:["added","removed","unchanged",...choices]} }));

function index(rows, side) {
  if (!Array.isArray(rows) || rows.length > 2000) throw Error(side + ": Expected up to 2000 records");
  const result = new Map();
  for (const [i, row] of rows.entries()) {
    try {
      fields(row, ["id", "text"]);
      if (typeof row.id !== "string" || !row.id.trim() || !row.id.isWellFormed() ||
          row.id.length > 256 || Array.from(row.id).length > 128 || result.has(row.id))
        throw Error("Expected unique valid record IDs");
      validate({ question: "Compare", text: row.text });
      result.set(row.id, row.text);
    } catch (e) {
      throw Error(side + " item " + i + ": " + e.message);
    }
  }
  return result;
}

export function prepare(args) {
  fields(args,["before","after"]);
  const before = index(args.before, "before"), after = index(args.after, "after");
  const items = [];
  let expandedBytes = 0;
  const changes = Array.from(new Set([...before.keys(),...after.keys()]), (id, i) => {
    if (!before.has(id)) return {id,change:"added"};
    if (!after.has(id)) return {id,change:"removed"};
    if (before.get(id) === after.get(id)) return {id,change:"unchanged"};
    const text = JSON.stringify([before.get(id), after.get(id)]);
    try {
      items.push(validate({ question:"Does the second version change any material fact, obligation or intent of the first? If equivalent, choose reworded.",
        text, choices }));
    } catch (e) {
      throw Error("before item " + i + " (encoded pair): " + e.message);
    }
    expandedBytes += Buffer.byteLength(text);
    return {id, position:items.length - 1};
  });
  const finish = labels => changes.map(row => row.change ? row : {id:row.id,change:labels[row.position]});
  return {
    key: "changes", items, expandedBytes, finish,
    split: items.length ? undefined : () => [],
    replyBound: { entries: finish(Array(items.length).fill(largestReplyValue(choices))) },
  };
}
