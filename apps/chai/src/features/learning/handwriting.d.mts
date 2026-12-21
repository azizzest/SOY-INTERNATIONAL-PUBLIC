export type WritingPoint = readonly [number, number];
export type WritingCell = readonly (readonly WritingPoint[])[];
export type WritingCells = readonly WritingCell[];
export function createWritingPracticeSubmission(input: {
  level: number; sessionId: string; wordId: string; mode: "guided" | "independent"; idempotencyKey: string;
  cells?: WritingCells; skip?: true;
}): {
  level: number; session_id: string; word_id: string; mode: "guided" | "independent"; idempotency_key: string;
  cells?: WritingCells; skip?: true;
};
export function createWritingAttempt(input: {
  level: number; wordId: string; mode: "guided" | "independent"; idempotencyKey: string; input: unknown; sessionId?: string;
}): Readonly<Record<string, unknown>>;
export function submitWriting(api: { submitWritingAttempt(input: unknown): unknown }, attempt: unknown): unknown;
