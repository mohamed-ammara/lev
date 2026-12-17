/** Share identical label sets without tying answers to their output order. */
export function batchFormat(items) {
  const properties = {};
  const definitions = {};
  const choices = {};
  const sets = new Map();
  const questions = {};
  for (const [i, item] of items.entries()) {
    const key = "q" + i;
    const signature = JSON.stringify(item.choices);
    if (!sets.has(signature)) {
      const id = "set" + sets.size;
      sets.set(signature, id);
      choices[id] = item.choices;
      definitions[id] = { type: "string", enum: item.choices };
    }
    const id = sets.get(signature);
    properties[key] = { $ref: "#/$defs/" + id };
    questions[key] = { question: item.question, text: item.text, choices: id };
  }
  const required = Object.keys(properties);
  return {
    input: { choices, questions },
    schema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
      $defs: definitions,
    },
    decode(raw) {
      let obj;
      try {
        obj = JSON.parse(raw);
      } catch {
        throw Error("Invalid batch JSON");
      }
      if (
        !obj ||
        Array.isArray(obj) ||
        typeof obj !== "object" ||
        Object.keys(obj).length !== required.length
      )
        throw Error("Invalid batch answer count");
      return JSON.stringify(
        required.map((key, i) => {
          if (!Object.hasOwn(obj, key) || !items[i].choices.includes(obj[key]))
            throw Error("Missing or invalid answer for " + key);
          return obj[key];
        }),
      );
    },
  };
}
