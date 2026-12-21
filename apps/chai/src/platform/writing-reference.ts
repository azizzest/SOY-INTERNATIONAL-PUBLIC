export type WritingReference = {
  strokes: string[];
  medians: [number, number][][];
  radStrokes?: unknown[];
};

export type WritingReferenceLoader = (character: string, signal?: AbortSignal) => Promise<WritingReference>;

const MAX_REFERENCE_BYTES = 128 * 1024;
// Canonical Hanzi source medians include small negative control-point overshoots.
const MIN_REFERENCE_COORDINATE = -128;
const MAX_REFERENCE_COORDINATE = 1024;

function decodeReference(value: unknown): WritingReference {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Invalid writing reference.");
  const row = value as Record<string, unknown>;
  if (!Array.isArray(row.medians) || !row.medians.length || row.medians.length > 36
    || (row.strokes !== undefined && (!Array.isArray(row.strokes) || (row.strokes.length !== 0 && row.strokes.length !== row.medians.length)
      || row.strokes.some((stroke) => typeof stroke !== "string" || !stroke || stroke.length > 20_000)))
    || row.medians.some((stroke) => !Array.isArray(stroke) || stroke.length < 2 || stroke.length > 256
      || stroke.some((point) => !Array.isArray(point) || point.length !== 2
        || !point.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate)
          && coordinate >= MIN_REFERENCE_COORDINATE && coordinate <= MAX_REFERENCE_COORDINATE)))) {
    throw new TypeError("Invalid writing reference.");
  }
  return { strokes: Array.isArray(row.strokes) ? row.strokes as string[] : [], medians: row.medians as [number, number][][],
    ...(Array.isArray(row.radStrokes) ? { radStrokes: row.radStrokes } : {}) };
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_REFERENCE_BYTES) throw new RangeError("Writing reference is too large.");
  if (!response.body) return response.json();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REFERENCE_BYTES) {
        await reader.cancel();
        throw new RangeError("Writing reference is too large.");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** Loads one authenticated, same-origin, private/no-store Hanzi reference. */
export function createWritingReferenceLoader(fetcher: typeof fetch, origin: string): WritingReferenceLoader {
  const sameOrigin = new URL(origin).origin;
  return async (character, signal) => {
    if ([...character].length !== 1 || !/\p{Unified_Ideograph}/u.test(character)) throw new TypeError("A single Han character is required.");
    const url = new URL(`/hanzi-data/${encodeURIComponent(character)}.json`, sameOrigin);
    if (url.origin !== sameOrigin) throw new TypeError("Cross-origin writing references are disabled.");
    const response = await fetcher(url, { method: "GET", credentials: "include", cache: "no-store", signal });
    if (!response.ok) throw new Error("Writing reference is unavailable.");
    return decodeReference(await readBoundedJson(response));
  };
}
