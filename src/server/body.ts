// A request body read up to a limit, so a body sent without a Content-Length (or with a false one)
// is held to it too: reading stops, and the stream is cancelled, once it passes `max` bytes.

/** The body's bytes, or null once they pass `max`. */
export async function bodyUpTo(request: Request, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null;
  if (request.body === null) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/** The body read up to `max` as JSON (an empty body as `empty`), or the answer that refuses it: 413 `too_large` past `max`, 400 `bad_request` for no JSON. */
export async function jsonUpTo(request: Request, max: number, empty: unknown): Promise<{ value: unknown } | { refused: Response }> {
  const bytes = await bodyUpTo(request, max);
  if (bytes === null) return { refused: Response.json({ error: 'too_large' }, { status: 413 }) };
  if (bytes.length === 0) return { value: empty };
  try {
    return { value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
  } catch {
    return { refused: Response.json({ error: 'bad_request' }, { status: 400 }) };
  }
}
