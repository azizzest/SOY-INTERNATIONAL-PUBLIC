import {
  isFourComponentAssessmentAvailable,
  LEARNING_RELEASE_GATES,
} from "./flags.mjs";

export const LEGACY_COMPONENTS = Object.freeze([
  "hanzi_translation",
  "pinyin_hanzi",
  "independent_writing",
]);

export const FOUR_COMPONENTS = Object.freeze([
  ...LEGACY_COMPONENTS,
  "listening",
]);

export function availableAssessmentComponents(version) {
  if (version === 1) return LEGACY_COMPONENTS;
  if (version === 2 && isFourComponentAssessmentAvailable()) return FOUR_COMPONENTS;
  return Object.freeze([]);
}

/** V2 has a separate AUDIO/security release gate and must not reach the Worker. */
export function assertFourComponentAssessmentDisabled() {
  throw new Error("Four-component assessments and Listening are unavailable pending separate approval.");
}

/** Results are returned unchanged; eligibility, scoring, retries and review are Worker-owned. */
export function presentAssessmentResult(serverResult) {
  if (!serverResult || typeof serverResult !== "object") {
    throw new TypeError("A server assessment result is required.");
  }
  return serverResult;
}
