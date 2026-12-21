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
  return validateItem(value, "");
}

// Never echo submitted keys or values in errors returned to MCP clients.
function validateItem(value, prefix) {
  function fail(reason) {
    throw Error(prefix + reason);
  }
  function checkString(name, s, max, allowBlank = false) {
    if (typeof s !== "string") fail(name + " must be a string");
    if (!s.isWellFormed()) fail(name + " must be valid Unicode");
    if (over(s, max)) fail(name + " must be at most " + max + " characters");
    if (!allowBlank && !s.trim()) fail(name + " must not be blank");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("expected an item object");
  const { question, text, choices = ["yes", "no"], ...extra } = value;
  if (Object.keys(extra).length)
    fail("only question, text and choices are allowed");
  checkString("question", question, 4096);
  checkString("text", text, 32768, true);
  if (!Array.isArray(choices)) fail("choices must be an array");
  if (choices.length < 2 || choices.length > 100)
    fail("choices must contain 2 to 100 labels");
  for (const [i, choice] of choices.entries())
    checkString("choices[" + i + "]", choice, 256);
  if (new Set(choices).size !== choices.length) fail("choices must be unique");
  return { question, text, choices };
}
export const batch = {
  name: "batch_judge",
  description: `Classify independent items in input order. Up to 10,000 items per call and 500 items per worker batch. Returns a JSON array of labels.`,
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
    args.items.length > 10000
  )
    throw Error("expected 1 to 10000 items");
  if (Object.keys(args).length !== 1) throw Error("only the items field is allowed");
  return Array.from(args.items, (item, i) => validateItem(item, "Item " + i + ": "));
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

export const score = {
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

export function scoreItems({ question, scale, items, ...extra }) {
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
  return items.map((text, i) => {
    validateItem({ question: "Score", text }, "Item " + i + ": ");
    return { question: prompt, choices, text };
  });
}
