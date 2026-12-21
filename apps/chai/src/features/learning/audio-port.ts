export type {
  ApprovedAudioManifestEntry,
  AudioLevel,
  AudioManifestQuery,
  AudioPort,
  WordId,
} from "../../../contracts/core";

import type { ApprovedAudioManifestEntry, AudioLevel, WordId } from "../../../contracts/core";
import { isCanonicalAudioWordId } from "../../../contracts/audio-word-id";

const MEDIA_TYPES = new Set(["audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/webm"]);

export function asAudioWordId(value: string): WordId | null {
  return isCanonicalAudioWordId(value) ? value as WordId : null;
}

/** Defense in depth: only play a manifest row's same-origin canonical stream URL. */
export function isApprovedAudioEntry(value: ApprovedAudioManifestEntry, level: AudioLevel, wordId: WordId, origin: string): boolean {
  if (value.word_id !== wordId || !isCanonicalAudioWordId(value.word_id, level) || !/^[a-f0-9]{64}$/.test(value.sha256)
    || !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > 2_000_000
    || !MEDIA_TYPES.has(value.media_type) || !["zh", "cmn"].includes(value.language)
    || !["lexical", "contextual"].includes(value.pronunciation_type)) return false;
  try {
    const url = new URL(value.url, origin);
    if (url.origin !== new URL(origin).origin || url.username || url.password || url.pathname !== `/api/v1/slm/audio/${level}/${wordId}` || url.hash) return false;
    if ([...url.searchParams.keys()].some((key) => key !== "grant") || url.searchParams.size > 1) return false;
    const grant = url.searchParams.get("grant");
    return grant === null || /^[A-Za-z0-9_-]{16,128}$/.test(grant);
  } catch { return false; }
}
