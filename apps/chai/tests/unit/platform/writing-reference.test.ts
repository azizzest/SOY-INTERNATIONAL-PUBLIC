import { describe, expect, it, vi } from "vitest";
import { createWritingReferenceLoader } from "../../../src/platform/writing-reference";

const reference = { strokes: ["M 0 0 L 1 1"], medians: [[[1, 2], [3, 4]]] };

describe("protected writing-reference transport", () => {
  it("uses the same-origin private route and validates the returned Hanzi data", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(reference), {
      status: 200, headers: { "content-type": "application/json", "cache-control": "private, no-store" },
    }));
    const load = createWritingReferenceLoader(fetcher, "https://soyint.org");
    await expect(load("三")).resolves.toEqual(reference);
    expect(fetcher).toHaveBeenCalledWith(new URL("https://soyint.org/hanzi-data/%E4%B8%89.json"), expect.objectContaining({
      method: "GET", credentials: "include", cache: "no-store",
    }));
  });

  it("accepts bounded negative median control points from canonical source data", async () => {
    const sourceReference = { strokes: ["M 0 0 L 1 1"], medians: [[[-76, 20], [1002, 900]]] };
    const fetcher = vi.fn(async () => Response.json(sourceReference, { status: 200 }));
    await expect(createWritingReferenceLoader(fetcher, "https://soyint.org")("明")).resolves.toEqual(sourceReference);
    const outOfBounds = vi.fn(async () => Response.json({ ...sourceReference, medians: [[[-129, 20], [1002, 900]]] }, { status: 200 }));
    await expect(createWritingReferenceLoader(outOfBounds, "https://soyint.org")("明")).rejects.toThrow("Invalid writing reference");
  });

  it("rejects invalid characters, mismatched references, and oversized streamed responses", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ strokes: ["M"], medians: [] }), { status: 200 }));
    const load = createWritingReferenceLoader(fetcher, "https://soyint.org");
    await expect(load("ab")).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    await expect(load("三")).rejects.toThrow("Invalid writing reference");

    const oversized = createWritingReferenceLoader(vi.fn(async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(128 * 1024 + 1)); controller.close(); },
    }), { status: 200 })), "https://soyint.org");
    await expect(oversized("三")).rejects.toThrow("too large");
  });

  it("does not parse an unauthorized response body", async () => {
    const response = vi.fn(async () => new Response("not-json", { status: 401 }));
    await expect(createWritingReferenceLoader(response, "https://soyint.org")("三")).rejects.toThrow("unavailable");
  });
});

it("accepts approved median-only reference responses", async () => {
  const fetcher = vi.fn(async () => Response.json({ medians: [[[1, 2], [3, 4]]] }));
  await expect(createWritingReferenceLoader(fetcher, "https://soyint.org")("一"))
    .resolves.toEqual({ strokes: [], medians: [[[1, 2], [3, 4]]] });
});
