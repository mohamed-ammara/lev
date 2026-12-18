export const MAX_FRAME = 8 * 1024 * 1024;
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
