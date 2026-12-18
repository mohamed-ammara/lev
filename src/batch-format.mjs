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
      if (typeof raw !== "string") throw Error("Invalid batch JSON");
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
      // A valid answer is a flat object of strings. JSON.parse collapses
      // duplicate keys, so count members in the original JSON as well.
      let quoted = false,
        members = 0;
      for (let i = 0; i < raw.length; i++) {
        if (quoted && raw[i] === "\\") i++;
        else if (raw[i] === '"') quoted = !quoted;
        else if (!quoted && raw[i] === ":") members++;
      }
      if (members !== required.length)
        throw Error("Invalid batch answer count");
      return JSON.stringify(
        required.map((key, i) => {
          if (!Object.hasOwn(obj, key) || !items[i].choices.includes(obj[key]))
            throw Error("Invalid batch answer");
          return obj[key];
        }),
      );
    },
  };
}
