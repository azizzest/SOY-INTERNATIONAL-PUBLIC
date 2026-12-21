import { PRIVATE_IDS } from '../../../../../workers/soyint-api/src/release-private-data.js';
import { describe, expect, it, vi } from "vitest";
import type { ApiClient, Decoder, Result, WordId } from "../../../contracts/core";
import type { SessionController, SessionState } from "../../../src/platform/session";
import { createAudioPort } from "../../../src/platform/audio";

const wordId = "WORD-000001" as WordId;
const entry = {
  word_id: wordId,
  language: "zh",
  pronunciation_type: "lexical",
  sha256: "a".repeat(64),
  bytes: 42,
  media_type: "audio/mpeg",
  url: `/api/v1/slm/audio/1/${wordId}`,
};

function makeSession(initial: SessionState = {
  status: "authenticated",
  user: { id: "learner-1", email: "learner@example.test", display_name: "Learner", language: "en", hsk_level: "1", verified: true },
  onboarding: null,
  renewalDue: false,
}) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    api: {
      getSnapshot: () => state,
      subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
      set(next: SessionState) { state = next; listeners.forEach((listener) => listener()); },
    },
    get state() { return state; },
  };
}

function makeApi(payload: unknown = { schema_version: 1, entries: [entry] }) {
  const request = vi.fn(async (_path: string, _options: unknown, decoder: Decoder<unknown>) => {
    try { return { ok: true, value: decoder.decode(payload) } as Result<unknown>; }
    catch (error) { return { ok: false, error: { kind: "decode", cause: error } } as Result<unknown>; }
  });
  return { api: { request } as unknown as ApiClient, request };
}

describe("authenticated direct-stream audio adapter", () => {
  it("accepts only authenticated, same-origin non-graded listening clips", async () => {
    const id = "b".repeat(32);
    const clip = { asset_id: id, kind: "sentence", text: "测试", word_ids: [wordId], character_codepoints: [], sha256: "a".repeat(64), bytes: 42, media_type: "audio/mpeg", url: `/api/v1/slm/listening-practice/${id}` };
    const session = makeSession();
    const { api } = makeApi({ schema_version: 1, entries: [clip], next_cursor: null });
    const port = createAudioPort(api, session.api as unknown as SessionController, true, "https://soyint.org");
    expect((await port.loadListeningPractice!({ level: 1, word_id: wordId })).ok).toBe(true);
    const unsafe = makeApi({ schema_version: 1, entries: [{ ...clip, url: "https://evil.example/clip" }], next_cursor: null });
    const rejected = createAudioPort(unsafe.api, session.api as unknown as SessionController, true, "https://soyint.org");
    expect((await rejected.loadListeningPractice!({ level: 1, word_id: wordId })).ok).toBe(false);
    session.api.set({ status: "anonymous", user: null, onboarding: null, renewalDue: false });
    expect((await port.loadListeningPractice!({ level: 1, word_id: wordId })).ok).toBe(false);
  });
  it("accepts standalone characters without claiming a word reading", async () => {
    const id = "c".repeat(32);
    const clip = { asset_id: id, kind: "character", text: "中", word_ids: [], character_codepoints: ["U+4E2D"], sha256: "a".repeat(64), bytes: 42, media_type: "audio/mpeg", url: `/api/v1/slm/listening-practice/${id}` };
    const session = makeSession();
    const { api, request } = makeApi({ schema_version: 1, entries: [clip], next_cursor: null });
    const port = createAudioPort(api, session.api as unknown as SessionController, true, "https://soyint.org");
    expect((await port.loadListeningCharacters!()).ok).toBe(true);
    expect(request).toHaveBeenCalledWith("/api/v1/slm/listening-practice/characters", { query: {}, signal: undefined, cache: "no-store" }, expect.any(Object));
    const invalid = makeApi({ schema_version: 1, entries: [{ ...clip, character_codepoints: ["U+6587"] }], next_cursor: null });
    expect((await createAudioPort(invalid.api, session.api as unknown as SessionController, true, "https://soyint.org").loadListeningCharacters!()).ok).toBe(false);
  });
  it("preserves canonical BOOKVOC identifiers only at their encoded level", async () => {
    const id = PRIVATE_IDS[0] as WordId;
    const row = { ...entry, word_id: id, url: `/api/v1/slm/audio/4/${id}` };
    const { api } = makeApi({ schema_version: 1, entries: [row] });
    const port = createAudioPort(api, makeSession().api as unknown as SessionController, true, "https://soyint.org");
    expect((await port.loadManifest({ level: 4, word_id: id })).ok).toBe(true);
    expect((await port.loadManifest({ level: 3, word_id: id })).ok).toBe(false);
  });
  it("preserves source-backed BOOKVOC hash identifiers", async () => {
    const id = "BOOKVOC-0123456789abcdef01234567" as WordId;
    const row = { ...entry, word_id: id, url: `/api/v1/slm/audio/2/${id}` };
    const { api } = makeApi({ schema_version: 1, entries: [row] });
    const port = createAudioPort(api, makeSession().api as unknown as SessionController, true, "https://soyint.org");
    expect((await port.loadManifest({ level: 2, word_id: id })).ok).toBe(true);
  });
  it("fails closed and makes no request while disabled", async () => {
    const session = makeSession();
    const { api, request } = makeApi();
    const port = createAudioPort(api, session.api as unknown as SessionController, false, "https://soyint.org");

    expect(port.gate).toBe("disabled");
    expect(port.canPlay(wordId, 1)).toBe(false);
    expect((await port.loadManifest({ level: 1, word_id: wordId })).ok).toBe(false);
    expect((await port.requestPlayback(wordId, 1)).ok).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it("loads only a same-origin approved row with no-store and binds visibility to the session", async () => {
    const session = makeSession();
    const { api, request } = makeApi();
    const port = createAudioPort(api, session.api as unknown as SessionController, true, "https://soyint.org");

    expect(port.canPlay(wordId, 1)).toBe(false);
    const result = await port.loadManifest({ level: 1, word_id: wordId });
    expect(result.ok).toBe(true);
    expect(port.canPlay(wordId, 1)).toBe(true);
    expect(request).toHaveBeenCalledWith(
      "/api/v1/slm/audio-manifest",
      { query: { level: 1, word_id: wordId }, signal: undefined, cache: "no-store" },
      expect.any(Object),
    );

    session.api.set({ status: "anonymous", user: null, onboarding: null, renewalDue: false });
    expect(port.canPlay(wordId, 1)).toBe(false);
  });

  it.each([
    { ...entry, url: "https://attacker.example/audio.mp3" },
    { ...entry, url: `/api/v1/slm/audio/2/${wordId}` },
    { ...entry, url: `/api/v1/slm/audio/1/${wordId}?redirect=https://attacker.example` },
    { ...entry, word_id: "WORD-000002", url: `/api/v1/slm/audio/1/WORD-000002` },
  ])("rejects unsafe or mismatched manifest URLs", async (unsafeEntry) => {
    const session = makeSession();
    const { api } = makeApi({ schema_version: 1, entries: [unsafeEntry] });
    const port = createAudioPort(api, session.api as unknown as SessionController, true, "https://soyint.org");
    expect((await port.loadManifest({ level: 1, word_id: wordId })).ok).toBe(false);
    expect(port.canPlay(wordId, 1)).toBe(false);
  });

  it("does not cache a manifest response after the authenticated session changes in flight", async () => {
    const session = makeSession();
    let resolveRequest!: (value: Result<unknown>) => void;
    const api = {
      request: vi.fn((_path: string, _options: unknown, decoder: Decoder<unknown>) => new Promise<Result<unknown>>((resolve) => {
        resolveRequest = (value) => {
          if (value.ok) {
            try { resolve({ ok: true, value: decoder.decode(value.value) }); }
            catch (error) { resolve({ ok: false, error: { kind: "decode", cause: error } }); }
          } else resolve(value);
        };
      })),
    } as unknown as ApiClient;
    const port = createAudioPort(api, session.api as unknown as SessionController, true, "https://soyint.org");
    const pending = port.loadManifest({ level: 1, word_id: wordId });
    session.api.set({ status: "anonymous", user: null, onboarding: null, renewalDue: false });
    resolveRequest({ ok: true, value: { schema_version: 1, entries: [entry] } });
    expect((await pending).ok).toBe(false);
    expect(port.canPlay(wordId, 1)).toBe(false);
  });
});
