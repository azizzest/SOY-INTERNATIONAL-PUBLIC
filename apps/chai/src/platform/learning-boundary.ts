import type { JsonValue, LearningPort, Result } from "../../contracts/core";

/** Maximum UI allocation for one Worker-supplied handwriting prompt. This is
 * a client resource ceiling, not an assessment or grading rule in SOY. */
export const MAX_RENDERED_WRITING_CELLS = 64;

const PRIVATE_QUESTION_FIELDS = new Set([
  "answer", "answers", "answer_key", "answer_index", "answer_value",
  "accepted_answer", "solution", "solutions", "correct_answer",
  "correct_answers", "correct_choice", "correct_choice_id", "correct_index",
  "correct_option", "correct_option_id", "expected", "expected_answer",
  "is_correct", "score", "scoring", "grading", "passed",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSafeWritingCellCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= MAX_RENDERED_WRITING_CELLS;
}

function containsPrivateQuestionField(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsPrivateQuestionField);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([key, child]) => {
    const normalizedKey = key.toLowerCase().replace(/[\s-]+/g, "_");
    const privateScoreOrGradingDetail = /^(?:score|grading)_/.test(normalizedKey);
    return PRIVATE_QUESTION_FIELDS.has(normalizedKey) || privateScoreOrGradingDetail || containsPrivateQuestionField(child);
  });
}

function containsUnsafeWritingPayload(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsUnsafeWritingPayload);
  if (!isRecord(value)) return false;

  for (const [key, child] of Object.entries(value)) {
    if (key === "writing_cells" && !isSafeWritingCellCount(child)) return true;
    if (key === "hanzi" && typeof child === "string" && [...child.matchAll(/\p{Unified_Ideograph}/gu)].length > MAX_RENDERED_WRITING_CELLS) return true;
    if (key === "questions" && containsPrivateQuestionField(child)) return true;
    if (containsUnsafeWritingPayload(child)) return true;
  }
  return false;
}

/** Reject malformed Worker projections before feature components allocate UI. */
export function guardLearningResult(result: Result<JsonValue>): Result<JsonValue> {
  if (!result.ok || !containsUnsafeWritingPayload(result.value)) return result;
  return {
    ok: false,
    error: { kind: "decode", message: "The learning response is outside the supported display bounds." },
  };
}

/** Apply the same fail-closed response boundary to live and synthetic ports. */
export function guardLearningPort(port: LearningPort): LearningPort {
  // Verified feature adapters freeze their public method table. Return a new
  // plain method table instead of proxying the frozen object, which would
  // violate Proxy invariants when wrapping read-only method properties.
  return Object.fromEntries(Object.entries(port).map(([key, member]) => {
    if (typeof member !== "function") return [key, member];
    return [key, async (...args: unknown[]) => {
      const result = await Reflect.apply(member, port, args) as Result<JsonValue>;
      return guardLearningResult(result);
    }];
  })) as LearningPort;
}
