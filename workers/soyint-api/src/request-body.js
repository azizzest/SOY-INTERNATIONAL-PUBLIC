export async function readBoundedText(request, maxBytes) {
  const declaredLength = request.headers.get('Content-Length');
  if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > maxBytes)) {
    try { await request.body?.cancel(); } catch {}
    return { text: null, tooLarge: true };
  }
  if (!request.body) return { text: null, tooLarge: false };
  const reader = request.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        try { await reader.cancel(); } catch {}
        return { text: null, tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    try { await reader.cancel(); } catch {}
    return { text: null, tooLarge: false };
  }
  const input = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { input.set(chunk, offset); offset += chunk.byteLength; }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(input), tooLarge: false };
  } catch {
    return { text: null, tooLarge: false };
  }
}

export async function readBoundedJson(request, maxBytes) {
  const { text, tooLarge } = await readBoundedText(request, maxBytes);
  if (tooLarge || text === null) return { value: null, tooLarge };
  try {
    const parsed = JSON.parse(text);
    return { value: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null, tooLarge: false };
  } catch {
    return { value: null, tooLarge: false };
  }
}
