import { readdirSync } from "node:fs";

// Discover only packaged sibling modules, never files in the client workspace.
export const operations = new Map();
for (const file of readdirSync(new URL(".", import.meta.url), { withFileTypes: true })) {
  if (!file.isFile() || !/^operation-[a-z]+[.]mjs$/.test(file.name)) continue;
  const { definition, prepare } = await import(new URL(file.name, import.meta.url));
  if ((!definition.name.startsWith("batch_") && definition.name !== "semantic_diff") || operations.has(definition.name))
    throw Error("Invalid Lev operation");
  operations.set(definition.name, { definition, prepare });
}
export const operationTools = Array.from(operations.values(), op => op.definition)
  .sort((a, b) => a.name.localeCompare(b.name));
