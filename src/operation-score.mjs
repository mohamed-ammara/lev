import { validate } from "./tools.mjs";
import { define, fields, object, question, texts, checkTexts } from "./operation.mjs";

export const definition = define("batch_score",
  "Score each text independently on an inclusive integer scale [min, max] with 2 to 100 values. Higher means a stronger match. Describe the rubric in question. Returns scores in input order.",
  object({
    question, items: texts(10000),
    scale: {
      type: "array", minItems: 2, maxItems: 2,
      items: { type: "integer", minimum: -1000000, maximum: 1000000 },
    },
  }), "scores", { type: "integer" });

export function prepare(args) {
  fields(args, ["question", "items", "scale"]);
  const { question, scale, items } = args;
  if (!Array.isArray(scale) || scale.length !== 2 ||
      !Array.from(scale).every(n => Number.isInteger(n) && Math.abs(n) <= 1000000))
    throw Error("scale requires two integers between -1000000 and 1000000");
  const [low, high] = scale;
  if (high <= low || high - low >= 100)
    throw Error("scale must span 2 to 100 ascending values");
  checkTexts(items, 10000);
  const choices = Array.from({ length: high - low + 1 }, (_, i) => String(low + i));
  validate({ question, choices, text: "" });
  const prompt = "Score from " + low + " (lowest) to " + high + " (highest). " + question;
  return {
    key: "scores",
    replyBound: { count: items.length, largest: -1000000 },
    items: items.map(text => ({ question: prompt, choices, text })),
    finish: labels => labels.map(Number),
  };
}
