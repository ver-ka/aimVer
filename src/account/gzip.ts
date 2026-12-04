// gzip through CompressionStream / DecompressionStream, which browsers and Node both have.

export class GzipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GzipError';
  }
}

/** Writes `bytes` into a transform without waiting (the reader drains it meanwhile); a write error surfaces on the read side. */
function feed(stream: CompressionStream | DecompressionStream, bytes: Uint8Array): void {
  const writer = stream.writable.getWriter();
  writer.write(bytes as Uint8Array<ArrayBuffer>).catch(() => {});
  writer.close().catch(() => {});
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream('gzip');
  feed(stream, bytes);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = stream.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  return concat(chunks, total);
}

/** Rejects with GzipError once the output passes maxBytes, or on a corrupt or cut stream. */
export async function gunzipCapped(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const stream = new DecompressionStream('gzip');
  feed(stream, bytes);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = stream.readable.getReader();
  for (;;) {
    let next: ReadableStreamReadResult<Uint8Array>;
    try {
      next = await reader.read();
    } catch {
      throw new GzipError('corrupt gzip');
    }
    if (next.done) break;
    total += next.value.length;
    if (total > maxBytes) {
      reader.cancel().catch(() => {});
      throw new GzipError('too large');
    }
    chunks.push(next.value);
  }
  return concat(chunks, total);
}
