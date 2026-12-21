import { define, fields, object, question, texts, checkTexts } from "./operation.mjs";
import { validate } from "./tools.mjs";

export const definition = define("batch_rank",
  "Rank texts against one rubric. Return up to top_k zero-based indices and integer scores, best first. Ties keep input order.",
  object({ question, items: texts(10000), top_k: { type: "integer", minimum: 1, maximum: 10000 } },
    ["question", "items"]),
  "ranking", object({ index: { type: "integer", minimum: 0 },
    score: { type: "integer", minimum: 1, maximum: 100 } }));

export function prepare(args) {
  fields(args, ["question", "items", "top_k"]);
  checkTexts(args.items, 10000);
  const { items, question, top_k = items.length } = args;
  validate({ question, text: "" });
  if (!Number.isInteger(top_k) || top_k < 1 || top_k > items.length)
    throw Error("top_k must be between 1 and the number of texts");
  const choices = Array.from({ length: 100 }, (_, i) => String(i + 1));
  const rubric = "Rate suitability from 1 (worst) to 100 (best). " + question;
  return {
    key: "ranking",
    replyBound: { count: top_k, largest: { index: items.length - 1, score: 100 } },
    items: items.map(text => ({ text, question: rubric, choices })),
    finish: labels => labels.map((label, index) => ({ index, score: Number(label) }))
      .sort((a, b) => b.score - a.score || a.index - b.index).slice(0, top_k),
  };
}
