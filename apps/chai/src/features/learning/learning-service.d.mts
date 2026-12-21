import type { ApiQuery, JsonValue, Result } from "../../../contracts/core";

export interface LearningApiV1 {
  getCurriculumWords(query?: ApiQuery, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getLessonWords(input: { level: number; lessonId: string; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getProgress(input: { level: number; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getProgressPage?(input: { level: number; cursor?: string; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getProgressSummary?(input: { level: number; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  saveProgress(input: { level: number; word_id: string; state: "NOT_STARTED" | "LEARNING"; expected_revision: number }, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getSession(query?: ApiQuery, signal?: AbortSignal): Promise<Result<JsonValue>>;
  saveSession(input: JsonValue, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getRetention(input: { level: number; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getRecovery(input: { level: number; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  assignRecovery(input: { level: number }, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getRecoveryAssignment(input: { lessonId: string; level: number; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getWritingPractice(query: { session_id: string; word_id?: string; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  createWritingPractice(input: JsonValue, signal?: AbortSignal): Promise<Result<JsonValue>>;
  submitWritingAttempt(input: JsonValue, signal?: AbortSignal): Promise<Result<JsonValue>>;
  startAssessment(input: { level: number; lesson_id: string; kind: "initial" | "delayed"; idempotency_key: string; language?: "en" | "ru" | "tg" }, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getAssessment(input: { attempt_id: string; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  saveAssessment(input: JsonValue, signal?: AbortSignal): Promise<Result<JsonValue>>;
  submitAssessment(input: { attempt_id: string }, signal?: AbortSignal): Promise<Result<JsonValue>>;
  startFinalExam(input: { level: number; language: "en" | "ru" | "tg"; idempotency_key: string }, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getFinalExam(input: { attempt_id: string; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  saveFinalExamAnswer(input: JsonValue, signal?: AbortSignal): Promise<Result<JsonValue>>;
  submitFinalExam(input: { attempt_id: string }, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getCourseCertificates(signal?: AbortSignal): Promise<Result<JsonValue>>;
  getCourseCertificate(input: { verification_id: string; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getCertificationRequirements(input: { level: number; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getSlmCertificates(signal?: AbortSignal): Promise<Result<JsonValue>>;
  getSlmCertificate(input: { certificateId: string; signal?: AbortSignal }): Promise<Result<JsonValue>>;
  issueSlmCertificate(input: { exam_id: string; first_name: string; last_name: string; confirm: true }, signal?: AbortSignal): Promise<Result<JsonValue>>;
}

export interface LearningService extends LearningApiV1 {}
export function createLearningService(api: LearningApiV1): LearningService;
