import type {
  ApprovedAudioManifestEntry,
  AudioLevel,
  AudioManifestQuery,
  AudioPort,
  ListeningPracticeEntry,
  ListeningPracticePage,
  ApiClient,
  Decoder,
  Result,
  WordId,
} from "../../contracts/core";
import type { SessionController } from "./session";
import { isCanonicalAudioWordId } from "../../contracts/audio-word-id";

const MEDIA_TYPES = new Set(["audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/webm"]);
const SHA256 = /^[a-f0-9]{64}$/;

function listeningDecoder(origin: string, level?: AudioLevel): Decoder<ListeningPracticePage> {
  return { decode(input) {
    if (!input || typeof input !== "object") throw new TypeError("Invalid listening envelope");
    const envelope = input as Record<string, unknown>;
    if (envelope.schema_version !== 1 || !Array.isArray(envelope.entries) || envelope.entries.length > 50
      || (envelope.next_cursor !== null && (typeof envelope.next_cursor !== "string" || !/^[a-f0-9]{32}$/.test(envelope.next_cursor)))) throw new TypeError("Invalid listening entries");
    const entries = envelope.entries.map((candidate): ListeningPracticeEntry => {
      if (!candidate || typeof candidate !== "object") throw new TypeError("Invalid listening entry");
      const row = candidate as Record<string, unknown>;
      if (typeof row.asset_id !== "string" || !/^[a-f0-9]{32}$/.test(row.asset_id)
        || (row.kind !== "sentence" && row.kind !== "character") || typeof row.text !== "string" || !row.text.trim() || row.text.length > 1000
        || !Array.isArray(row.word_ids) || (row.kind === "sentence" && !row.word_ids.length) || row.word_ids.length > 100
        || !row.word_ids.every((id: unknown) => level !== undefined && typeof id === "string" && isCanonicalAudioWordId(id, level))
        || !Array.isArray(row.character_codepoints)
        || JSON.stringify(row.character_codepoints) !== JSON.stringify(row.kind === "character" ? [...row.text].map(c => `U+${c.codePointAt(0)!.toString(16).toUpperCase()}`) : [])
        || typeof row.sha256 !== "string" || !SHA256.test(row.sha256) || typeof row.bytes !== "number"
        || !Number.isInteger(row.bytes) || row.bytes < 1 || row.bytes > 2_000_000 || row.media_type !== "audio/mpeg"
        || typeof row.url !== "string") throw new TypeError("Invalid listening fields");
      const url = new URL(row.url, origin);
      if (url.origin !== new URL(origin).origin || url.pathname !== `/api/v1/slm/listening-practice/${row.asset_id}` || url.search || url.hash) throw new TypeError("Invalid listening URL");
      return { asset_id: row.asset_id, kind: row.kind, text: row.text, word_ids: row.word_ids as WordId[], character_codepoints: row.character_codepoints as string[], sha256: row.sha256, bytes: row.bytes, media_type: "audio/mpeg", url: url.pathname };
    });
    if (new Set(entries.map((entry) => entry.asset_id)).size !== entries.length) throw new TypeError("Duplicate listening entry");
    return { entries, next_cursor: envelope.next_cursor as string | null };
  } };
}

function manifestDecoder(origin: string, level: AudioLevel): Decoder<readonly ApprovedAudioManifestEntry[]> {
  return {
    decode(input) {
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Invalid audio manifest envelope");
      const envelope = input as Record<string, unknown>;
      if (envelope.schema_version !== 1 || !Array.isArray(envelope.entries)) throw new TypeError("Invalid audio manifest version");
      const entries: ApprovedAudioManifestEntry[] = envelope.entries.map((candidate) => {
        if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new TypeError("Invalid audio manifest entry");
        const row = candidate as Record<string, unknown>;
        if (typeof row.word_id !== "string" || !isCanonicalAudioWordId(row.word_id, level)
          || (row.language !== "zh" && row.language !== "cmn")
          || (row.pronunciation_type !== "lexical" && row.pronunciation_type !== "contextual")
          || typeof row.sha256 !== "string" || !SHA256.test(row.sha256)
          || typeof row.bytes !== "number" || !Number.isInteger(row.bytes) || row.bytes < 1 || row.bytes > 2_000_000
          || typeof row.media_type !== "string" || !MEDIA_TYPES.has(row.media_type)
          || typeof row.url !== "string") throw new TypeError("Invalid audio manifest fields");

        const url = new URL(row.url, origin);
        if (url.origin !== new URL(origin).origin
          || url.pathname !== `/api/v1/slm/audio/${level}/${row.word_id}`
          || url.hash || [...url.searchParams.keys()].some((key) => key !== "grant")) {
          throw new TypeError("Audio stream URL does not match the canonical manifest row");
        }
        const grant = url.searchParams.get("grant");
        if (url.searchParams.size > 1 || (grant !== null && !/^[A-Za-z0-9_-]{16,128}$/.test(grant))) {
          throw new TypeError("Invalid audio stream authorization parameter");
        }
        return {
          word_id: row.word_id as WordId,
          language: row.language,
          pronunciation_type: row.pronunciation_type,
          sha256: row.sha256,
          bytes: row.bytes,
          media_type: row.media_type as ApprovedAudioManifestEntry["media_type"],
          url: url.pathname + url.search,
        };
      });
      if (new Set(entries.map((entry) => entry.word_id)).size !== entries.length) throw new TypeError("Duplicate audio manifest word");
      return entries;
    },
  };
}

function unavailable(kind: "feature_disabled" | "unauthenticated" | "forbidden" | "decode"): Result<never> {
  return { ok: false, error: { kind, message: "Approved audio is unavailable for this session." } };
}

export function createAudioPort(
  api: ApiClient,
  session: SessionController,
  enabled = false,
  origin = typeof window === "undefined" ? "http://localhost" : window.location.origin,
): AudioPort {
  const entriesByLevel = new Map<AudioLevel, Map<WordId, ApprovedAudioManifestEntry>>();
  let ownerId: string | null = null;
  let sessionRevision = 0;

  const currentOwner = (): string | null => {
    const snapshot = session.getSnapshot();
    if (snapshot.status !== "authenticated" || !snapshot.user?.verified) {
      ownerId = null;
      entriesByLevel.clear();
      return null;
    }
    if (ownerId !== snapshot.user.id) {
      ownerId = snapshot.user.id;
      entriesByLevel.clear();
    }
    return ownerId;
  };

  // Session refresh, logout, and identity rotation invalidate the local manifest cache.
  session.subscribe(() => {
    sessionRevision += 1;
    const snapshot = session.getSnapshot();
    ownerId = snapshot.status === "authenticated" && snapshot.user?.verified ? snapshot.user.id : null;
    entriesByLevel.clear();
  });

  const port: AudioPort = {
    gate: enabled ? "approved" : "disabled",
    async loadListeningCharacters(cursor, signal) {
      if (!enabled) return unavailable("feature_disabled");
      const owner = currentOwner();
      if (!owner) return unavailable("unauthenticated");
      const revision = sessionRevision;
      const result = await api.request("/api/v1/slm/listening-practice/characters", { query: cursor ? { cursor } : {}, signal, cache: "no-store" }, listeningDecoder(origin));
      if (revision !== sessionRevision || currentOwner() !== owner) return unavailable("unauthenticated");
      if (result.ok && result.value.entries.some(entry => entry.kind !== "character" || entry.word_ids.length)) return unavailable("decode");
      return result;
    },
    async loadListeningPractice(query, signal) {
      if (!enabled) return unavailable("feature_disabled");
      const owner = currentOwner();
      if (!owner) return unavailable("unauthenticated");
      const revision = sessionRevision;
      const result = await api.request("/api/v1/slm/listening-practice", { query, signal, cache: "no-store" }, listeningDecoder(origin, query.level));
      if (revision !== sessionRevision || currentOwner() !== owner) return unavailable("unauthenticated");
      if (result.ok && "word_id" in query && result.value.entries.some((entry) => !entry.word_ids.includes(query.word_id))) return unavailable("decode");
      return result;
    },
    canPlay(wordId, level) {
      if (!enabled || !currentOwner()) return false;
      return entriesByLevel.get(level)?.has(wordId) ?? false;
    },
    async loadManifest(query: AudioManifestQuery, signal?: AbortSignal) {
      if (!enabled) return unavailable("feature_disabled");
      const owner = currentOwner();
      if (!owner) return unavailable("unauthenticated");
      const requestRevision = sessionRevision;
      const result = await api.request(
        "/api/v1/slm/audio-manifest",
        { query, signal, cache: "no-store" },
        manifestDecoder(origin, query.level),
      );
      if (!result.ok) return result;
      if (requestRevision !== sessionRevision || currentOwner() !== owner) return unavailable("unauthenticated");
      if ("word_id" in query && result.value.some((entry) => entry.word_id !== query.word_id)) return unavailable("decode");
      const existing = entriesByLevel.get(query.level) ?? new Map<WordId, ApprovedAudioManifestEntry>();
      for (const entry of result.value) existing.set(entry.word_id, entry);
      entriesByLevel.set(query.level, existing);
      return result;
    },
    async requestPlayback(wordId: WordId, level: AudioLevel, signal?: AbortSignal) {
      if (!enabled) return unavailable("feature_disabled");
      if (!currentOwner()) return unavailable("unauthenticated");
      const entries = await port.loadManifest({ level, word_id: wordId }, signal);
      if (!entries.ok) return entries;
      const entry = entries.value.find((candidate) => candidate.word_id === wordId);
      return entry ? { ok: true, value: entry } : unavailable("forbidden");
    },
  };
  return port;
}
