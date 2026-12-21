import { createReadStream } from "node:fs";

const maxRow = 1024 * 1024;

async function* chunks(path) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for await (const chunk of createReadStream(path))
    yield decoder.decode(chunk, { stream: true });
  yield decoder.decode();
}

// Parse a record at a time. Keep the closing quote pending across chunks
// because the next character may be a second quote escaping the first.
async function* csv(path) {
  let row = [], field = "", size = 0;
  let quoted = false, closed = false, cr = false;
  for await (const chunk of chunks(path)) {
    for (const ch of chunk) {
      if (cr) {
        cr = false;
        if (ch === "\n") continue;
      }
      size += ch.length;
      if (size > maxRow) throw Error("CSV record too large");
      if (quoted) {
        if (ch === '"') {
          quoted = false;
          closed = true;
        } else field += ch;
      } else if (ch === '"') {
        if (closed) field += '"';
        else if (field) throw Error("Unexpected CSV quote");
        closed = false;
        quoted = true;
      } else if (ch === "," || ch === "\r" || ch === "\n") {
        row.push(field);
        field = "";
        closed = false;
        if (ch !== ",") {
          cr = ch === "\r";
          if (size > 1) yield row;
          row = [];
          size = 0;
        }
      } else {
        if (closed) throw Error("Expected a CSV delimiter");
        field += ch;
      }
    }
  }
  if (quoted) throw Error("Unclosed CSV quote");
  if (size) yield [...row, field];
}

export function csvLine(values) {
  if (values.length === 1 && values[0] === "") return '""\r\n';
  return values.map(s => /[",\r\n]/.test(s)
    ? '"' + s.replaceAll('"', '""') + '"' : s).join(",") + "\r\n";
}

// JSON.stringify silently writes null for numeric overflow, even in fields
// unrelated to the classification. Check every value before yielding the row.
function parseJSON(source) {
  return JSON.parse(source, (_, value) => {
    if (typeof value === "number" && !Number.isFinite(value))
      throw Error("Non-finite JSON number. Encode large values as strings.");
    return value;
  });
}

export async function* rows(path, format) {
  if (format === ".csv") {
    yield* csv(path);
    return;
  }
  let buffer = "";
  for await (const chunk of chunks(path)) {
    buffer += chunk;
    if (format === ".json") {
      if (buffer.length > 32 * maxRow) throw Error("JSON array too large");
      continue;
    }
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      if (line.length > maxRow) throw Error("JSONL record too large");
      if (line.trim()) yield parseJSON(line);
    }
    if (buffer.length > maxRow) throw Error("JSONL record too large");
  }
  if (format === ".json") {
    const data = parseJSON(buffer);
    if (!Array.isArray(data)) throw Error("Expected a JSON array");
    yield* data;
  } else if (buffer.trim()) yield parseJSON(buffer);
}
