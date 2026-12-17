export const tool = {
  name: "judge",
  description:
    "Ask GPT-6 Luna Low to classify supplied text. Returns one exact label. For yes/no omit choices. Supply numbered strings for scores.",
  inputSchema: {
    type: "object",
    required: ["question", "text"],
    additionalProperties: false,
    properties: {
      question: { type: "string", minLength: 1, maxLength: 4096 },
      text: { type: "string", maxLength: 32768 },
      choices: {
        type: "array",
        minItems: 2,
        maxItems: 100,
        uniqueItems: true,
        items: { type: "string", minLength: 1, maxLength: 256 },
      },
    },
  },
};
// Only strings with ambiguous UTF-16 lengths need a code point scan.
function over(s, max) {
  if (s.length <= max) return false;
  if (s.length > max * 2) return true;
  let n = 0;
  for (const _ of s) if (++n > max) return true;
  return false;
}
export function validate(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected an item object");
  const { question, text, choices = ["yes", "no"], ...extra } = value;
  if (
    typeof question !== "string" ||
    !question.isWellFormed() ||
    over(question, 4096) ||
    !question.trim() ||
    typeof text !== "string" ||
    !text.isWellFormed() ||
    over(text, 32768) ||
    Object.keys(extra).length ||
    !Array.isArray(choices) ||
    choices.length < 2 ||
    choices.length > 100 ||
    new Set(choices).size !== choices.length ||
    choices.some(
      (c) =>
        typeof c !== "string" || !c.isWellFormed() || over(c, 256) || !c.trim(),
    )
  )
    throw Error("Invalid question, text or choices");
  return { question, text, choices };
}
export const batch = {
  name: "batch_judge",
  description:
    "Classify independent items in input order. Up to 10,000 items per call, 10 workers and 500 items per worker batch. Returns a JSON array of labels.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["items"],
    properties: {
      items: {
        type: "array",
        minItems: 1,
        maxItems: 10000,
        items: tool.inputSchema,
      },
    },
  },
};

export function validateItems(args) {
  if (
    !Array.isArray(args?.items) ||
    !args.items.length ||
    args.items.length > 10000 ||
    Object.keys(args).length !== 1
  )
    throw Error("Expected 1 to 10000 items");
  return args.items.map(validate);
}
for (const [entry, key, schema] of [
  [tool, "label", { type: "string" }],
  [batch, "labels", { type: "array", items: { type: "string" } }],
]) {
  entry.outputSchema = {
    type: "object",
    required: [key],
    properties: { [key]: schema },
    additionalProperties: false,
  };
  entry.annotations = { readOnlyHint: true, openWorldHint: true };
}
