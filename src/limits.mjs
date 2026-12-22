export const MAX_FRAME = 8 * 1024 * 1024;
export const MAX_RESULT = 2 * 1024 * 1024 - 4096;

// A generated prompt or set of choices can push a previously valid row over
// the limit. Only expose the known split and index, never the model output.
export class EncodedInputError extends Error {
  constructor(index, split = "Item") {
    super(split + " " + index + " exceeds the encoded text or choice budget");
  }
}

export function operationResult(key, value) {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: { [key]: value },
  };
}

// A shorter string can cost more after UTF-8 encoding and JSON escaping.
export function largestReplyValue(values) {
  let largest, max = -1;
  for (const value of values) {
    const encoded = JSON.stringify(value);
    const bytes = Buffer.byteLength(encoded) + Buffer.byteLength(JSON.stringify(encoded));
    if (bytes > max) {
      largest = value;
      max = bytes;
    }
  }
  return largest;
}

// Most operations repeat one worst-case shape. When IDs vary in size, count
// each known entry separately so one long ID doesn't penalize the entire list.
export function checkOperationOutput({ key, replyBound }) {
  const { count, largest, entries } = replyBound ?? {};
  const empty = Buffer.byteLength(JSON.stringify(operationResult(key, [])));
  const size = entry => Buffer.byteLength(JSON.stringify(operationResult(key, [entry]))) - empty;
  let bytes = empty;
  if (Array.isArray(entries)) {
    bytes += 2 * Math.max(0, entries.length - 1);
    for (const entry of entries) {
      bytes += size(entry);
      if (bytes > MAX_RESULT) break;
    }
  } else {
    if (!Number.isSafeInteger(count) || count < 0 || largest === undefined)
      throw Error("Missing operation reply bound");
    bytes += count * size(largest) + 2 * Math.max(0, count - 1);
  }
  if (bytes > MAX_RESULT) throw Error("Potential reply exceeds 2 MiB. Split the request.");
}
// Discard an oversized frame until LF without building a giant JS string.
export async function* frames(input) {
  let buf = Buffer.allocUnsafe(65536),
    size = 0,
    discard = false;
  for await (const chunk of input) {
    let start = 0;
    while (start < chunk.length) {
      const lf = chunk.indexOf(10, start);
      const end = lf < 0 ? chunk.length : lf;
      const next = size + end - start;
      if (next > MAX_FRAME) discard = true;
      if (!discard) {
        if (next > buf.length) {
          const bigger = Buffer.allocUnsafe(
            Math.min(MAX_FRAME, Math.max(next, buf.length * 2)),
          );
          buf.copy(bigger, 0, 0, size);
          buf = bigger;
        }
        chunk.copy(buf, size, start, end);
        size = next;
      }
      if (lf < 0) break;
      const frame = discard ? null : Buffer.from(buf.subarray(0, size));
      if (buf.length > 65536) buf = Buffer.allocUnsafe(65536);
      yield frame;
      size = 0;
      discard = false;
      start = lf + 1;
    }
  }
  if (discard || size) yield discard ? null : buf.subarray(0, size);
}

// Reserve space for both structured labels and the escaped text copy.
export function checkOutput(items) {
  let bytes = 4096;
  for (const { choices } of items) {
    let max = 0;
    for (const label of choices) {
      const encoded = JSON.stringify(label);
      max = Math.max(
        max,
        Buffer.byteLength(encoded) +
          Buffer.byteLength(JSON.stringify(encoded)) +
          2,
      );
    }
    bytes += max;
    if (bytes > 2 * 1024 * 1024)
      throw Error("Potential reply exceeds 2 MiB. Split the request.");
  }
}
