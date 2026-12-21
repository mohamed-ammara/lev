import { tool, validate } from "./tools.mjs";

export const { question, choices, text } = tool.inputSchema.properties;
export const texts = maxItems => ({ type: "array", minItems: 1, maxItems, items: text });
export const object = (properties, required = Object.keys(properties)) => ({
  type: "object", properties, required, additionalProperties: false,
});

export function define(name, description, inputSchema, key, item) {
  return {
    name, description, inputSchema,
    outputSchema: object({ [key]: { type: "array", items: item } }),
    annotations: tool.annotations,
  };
}

export function fields(value, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(k => !allowed.includes(k)))
    throw Error("Unexpected fields or invalid object");
}

export function checkTexts(items, max) {
  if (!Array.isArray(items) || !items.length || items.length > max)
    throw Error("Expected 1 to " + max + " texts");
  for (const [i, text] of items.entries()) {
    try {
      validate({ question: "?", text });
    } catch (e) {
      throw Error("Item " + i + ": " + e.message);
    }
  }
}
