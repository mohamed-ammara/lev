import { define, fields, object, question, texts, checkTexts } from "./operation.mjs";
import { validate } from "./tools.mjs";

export const definition = define("batch_dedupe",
  "Group 2–100 short texts by meaning. Compares every pair and returns groups of original zero-based indices, including singletons.",
  object({ items: { ...texts(100), minItems: 2 }, question }, ["items"]),
  "groups", { type: "array", minItems: 1, items: { type: "integer", minimum: 0 } });

export function prepare(args) {
  fields(args, ["items", "question"]);
  checkTexts(args.items, 100);
  const { items, question = "Do these texts express the same meaning, including all material details?" } = args;
  if (items.length < 2) throw Error("Expected 2 to 100 texts");
  validate({ question, text: "" });
  // Each encoded string appears in n-1 pairs. Budget the expansion before
  // constructing any pair strings or reserving space in the MCP queue.
  const encoded = items.map(text => JSON.stringify(text));
  const sizes = encoded.map(text => Buffer.byteLength(text));
  let bytes = 0;
  for (let i = 1; i < items.length; i++) {
    for (let j = 0; j < i; j++) {
      bytes += sizes[j] + sizes[i] + 3;
      if (bytes > 8 * 1024 * 1024 || encoded[j].length + encoded[i].length + 3 > 32768)
        throw Error("Items " + j + " and " + i + ": Pair text budget exceeded. Use fewer or shorter texts.");
    }
  }
  return {
    key: "groups",
    replyBound: { count: items.length, largest: [items.length - 1] },
    expandedBytes: bytes,
    get items() {
      const choices = ["same", "different"];
      const pairs = [];
      for (let i = 1; i < encoded.length; i++)
        for (let j = 0; j < i; j++)
          pairs.push({ text: "[" + encoded[j] + "," + encoded[i] + "]", question, choices });
      return pairs;
    },
    finish(labels) {
      const groups = [];
      for (let i = 0; i < items.length; i++) {
        // Lower triangle in input order. Avoid chaining through ambiguous matches.
        const offset = i * (i - 1) / 2;
        const match = groups.find(group => group.every(j => labels[offset + j] === "same"));
        if (match) match.push(i);
        else groups.push([i]);
      }
      return groups;
    },
  };
}
