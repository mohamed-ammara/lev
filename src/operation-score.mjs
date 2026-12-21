import { tool, batch, validate } from "./tools.mjs";

export const definition = {
  name: "batch_score",
  description: "Score each text independently on an inclusive integer scale [min, max] with 2 to 100 values. Higher means a stronger match. Describe the rubric in question. Returns scores in input order.",
  annotations: batch.annotations,
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["question", "items", "scale"],
    properties: {
      question: tool.inputSchema.properties.question,
      scale: {
        type: "array", minItems: 2, maxItems: 2,
        items: { type: "integer", minimum: -1000000, maximum: 1000000 },
      },
      items: {
        type: "array", minItems: 1, maxItems: 10000,
        items: tool.inputSchema.properties.text,
      },
    },
  },
  outputSchema: {
    type: "object", additionalProperties: false, required: ["scores"],
    properties: { scores: { type: "array", items: { type: "integer" } } },
  },
};

function scoreItems({ question, scale, items, ...extra }) {
  if (Object.keys(extra).length) throw Error("only question, scale and items are allowed");
  if (!Array.isArray(scale) || scale.length !== 2 ||
      !scale.every(n => Number.isInteger(n) && Math.abs(n) <= 1000000))
    throw Error("scale requires two integers between -1000000 and 1000000");
  const [low, high] = scale;
  if (high <= low || high - low >= 100)
    throw Error("scale must span 2 to 100 ascending values");
  if (!Array.isArray(items) || !items.length || items.length > 10000)
    throw Error("expected 1 to 10000 texts");
  const choices = Array.from({ length: high - low + 1 }, (_, i) => String(low + i));
  validate({ question, choices, text: "" });
  const prompt = "Score from " + low + " (lowest) to " + high + " (highest). " + question;
  return items.map(text => {
    validate({ question: "Score", text });
    return { question: prompt, choices, text };
  });
}

export function prepare(args) {
  return { key: "scores", items: scoreItems(args), finish: labels => labels.map(Number) };
}
