/**
 * Build the verified writing-attempt autosave DTO. Stroke interpretation and
 * all writing grades remain in the Worker. `input` is passed through intact.
 */
export function createWritingAttempt({ level, wordId, mode, idempotencyKey, input, sessionId }) {
  if (!Number.isSafeInteger(level) || level < 1 || level > 4) throw new RangeError("level must be HSK 1–4.");
  if (typeof wordId !== "string" || !wordId) throw new TypeError("wordId is required.");
  if (mode !== "guided" && mode !== "independent") throw new TypeError("mode must be guided or independent.");
  if (typeof idempotencyKey !== "string" || !idempotencyKey) throw new TypeError("idempotencyKey is required.");
  if (input === undefined || input === null) throw new TypeError("Writing input is required.");
  return Object.freeze({
    level,
    word_id: wordId,
    mode,
    idempotency_key: idempotencyKey,
    input,
    ...(sessionId === undefined ? {} : { session_id: sessionId }),
  });
}

/** Create the separate session-bound writing-practice request without grading. */
export function createWritingPracticeSubmission({ level, sessionId, wordId, mode, idempotencyKey, cells, skip }) {
  if (!Number.isSafeInteger(level) || level < 1 || level > 4) throw new RangeError("level must be HSK 1–4.");
  for (const [name, value] of [["sessionId", sessionId], ["wordId", wordId], ["idempotencyKey", idempotencyKey]]) {
    if (typeof value !== "string" || !value) throw new TypeError(`${name} is required.`);
  }
  if (mode !== "guided" && mode !== "independent") throw new TypeError("mode must be guided or independent.");
  if (cells === undefined && skip !== true) throw new TypeError("Writing cells or an explicit skip are required.");
  return Object.freeze({
    level,
    session_id: sessionId,
    word_id: wordId,
    mode,
    idempotency_key: idempotencyKey,
    ...(cells === undefined ? {} : { cells }),
    ...(skip === undefined ? {} : { skip }),
  });
}

export function submitWriting(api, attempt) {
  if (typeof api?.submitWritingAttempt !== "function") throw new TypeError("A Worker-backed writing-attempt adapter is required.");
  return api.submitWritingAttempt(attempt);
}
