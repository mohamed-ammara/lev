import { define, fields, object, question, choices, texts, checkTexts } from "./operation.mjs";
import { validate } from "./tools.mjs";
import { largestReplyValue } from "./limits.mjs";

const key = { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_]{0,39}$" };
const criterion = object({ key, question, choices }, ["key", "question"]);
export const definition = define("batch_evaluate",
  "Evaluate every text against named criteria. Each criterion has its own question and optional choices. Up to 10000 total judgments.",
  object({ items: texts(5000), criteria: {
    type: "array", minItems: 2, maxItems: 20, items: criterion,
  } }), "evaluations", { type: "object", additionalProperties: { type: "string" } });

export function prepare(args) {
  fields(args, ["items", "criteria"]);
  checkTexts(args.items, 5000);
  const { items, criteria } = args;
  if (!Array.isArray(criteria) || criteria.length < 2 || criteria.length > 20 ||
      items.length * criteria.length > 10000)
    throw Error("Expected 2 to 20 criteria and at most 10000 judgments");
  const keys = new Set();
  const tasks = criteria.map((c, i) => {
    try {
      return criterionTask(c);
    } catch (e) {
      throw Error("Criterion " + i + ": " + e.message);
    }
  });
  function criterionTask(c) {
    fields(c, ["key", "question", "choices"]);
    if (typeof c.key !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(c.key) ||
        keys.has(c.key) || c.key === "constructor" || c.key === "prototype")
      throw Error("Expected distinct safe criterion keys");
    keys.add(c.key);
    return validate({ question: c.question, choices: c.choices, text: "" });
  }
  return {
    key: "evaluations",
    replyBound: {
      count: items.length,
      largest: Object.fromEntries(criteria.map(({ key }, i) =>
        [key, largestReplyValue(tasks[i].choices)])),
    },
    get items() {
      return items.flatMap(text => tasks.map(task => ({ ...task, text })));
    },
    finish: labels => items.map((_, i) => Object.fromEntries(
      criteria.map(({ key }, j) => [key, labels[i * criteria.length + j]]))),
  };
}
