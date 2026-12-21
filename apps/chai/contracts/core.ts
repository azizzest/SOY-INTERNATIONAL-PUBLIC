import type {
  SoyUniversityApplicationRequest,
  SoyUniversityApplicationResponse,
  SoyUniversityApplicationsResponse,
  SoyUniversityFavoritesResponse,
  SoyUniversitySearchResponse,
} from "./soy-v1";

/**
 * Proposed shared contracts for CHAI client workstreams.
 * These describe the client boundary, not a replacement SOY server schema.
 * Wire payloads must be verified against the deployed SOY route handlers/tests
 * before concrete codecs are written.
 */

export type Locale = "en" | "ru" | "tg";
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue | undefined };

/** Opaque, version-bearing identifiers. Never derive or rewrite these locally. */
export type CanonicalLessonId = string & { readonly __brand: "CanonicalLessonId" };
export type LegacyLessonId = string & { readonly __brand: "LegacyLessonId" };
export type WordId = string & { readonly __brand: "WordId" };
export type AssessmentId = string & { readonly __brand: "AssessmentId" };
export type CertificateId = string & { readonly __brand: "CertificateId" };
export type UniversityId = string & { readonly __brand: "UniversityId" };

export type ApiErrorKind =
  | "network"
  | "aborted"
  | "http"
  | "unauthenticated"
  | "forbidden"
  | "validation"
  | "rate_limited"
  | "unavailable"
  | "decode"
  | "csrf_unavailable"
  | "feature_disabled";

/** Client-normalized error. `code` is preserved when the Worker supplies one. */
export interface ApiError {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly code?: string;
  readonly message?: string;
  readonly fieldErrors?: Readonly<Record<string, readonly string[]>>;
  readonly validationErrors?: readonly string[];
  readonly retryAfterSeconds?: number;
  readonly requestId?: string;
  readonly cause?: unknown;
}

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ApiError };

export interface Decoder<T> {
  /** Validate and map an unknown SOY wire payload. Must not trust a type cast. */
  decode(input: unknown): T;
}

export interface ApiRequestOptions {
  readonly method?: HttpMethod;
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>>;
  readonly body?: JsonValue;
  readonly signal?: AbortSignal;
  readonly cache?: "default" | "no-store";
  /** Mutations require a session-bound CSRF value; callers cannot opt out. */
  readonly csrf?: "required";
}

export interface ApiClient {
  request<T>(
    path: `/api/v1/${string}`,
    options: ApiRequestOptions,
    decoder: Decoder<T>,
  ): Promise<Result<T>>;
}

/** Provided by SECURITY; token source must be the validated SOY session flow. */
export interface CsrfTokenProvider {
  getSessionBoundToken(signal?: AbortSignal): Promise<string | null>;
}

/**
 * Portable adapter requirement: relative same-origin API URLs by default,
 * `credentials: "include"`, no client-set Origin header, and fail-closed CSRF
 * for POST/PUT/PATCH/DELETE. Cross-origin mode requires explicit service-owner
 * approval and must retain the SOY allowlist, cookie, and Fetch Metadata checks.
 */
export interface ApiTransportPolicy {
  readonly baseUrl: "same-origin" | URL;
  readonly credentials: "include";
  readonly csrfTokens: CsrfTokenProvider;
  readonly fetcher?: typeof fetch;
}

// -- ACCOUNT ---------------------------------------------------------------

export interface AccountSession {
  readonly authenticated: boolean;
  readonly userId?: string;
  readonly emailVerified?: boolean;
  readonly locale?: Locale;
}

export interface AccountProfile {
  readonly id: string;
  readonly email: string;
  readonly display_name: string;
  readonly language: Locale;
  readonly hsk_level: "1" | "2" | "3" | "4";
  readonly verified: boolean;
}

export interface RegisterInput {
  readonly email: string;
  readonly password: string;
  readonly displayName?: string;
  readonly ageConfirmed: true;
  readonly termsAccepted: true;
  readonly privacyAcknowledged: true;
  readonly termsVersion: string;
  readonly privacyVersion: string;
}

export interface LoginInput {
  readonly email: string;
  readonly password: string;
  readonly rememberMe?: boolean;
}

export interface AccountPort {
  getSession(signal?: AbortSignal): Promise<Result<AccountSession>>;
  register(input: RegisterInput, signal?: AbortSignal): Promise<Result<void>>;
  login(input: LoginInput, signal?: AbortSignal): Promise<Result<AccountSession>>;
  logout(signal?: AbortSignal): Promise<Result<void>>;
  renew(signal?: AbortSignal): Promise<Result<AccountSession>>;
  getProfile(signal?: AbortSignal): Promise<Result<AccountProfile>>;
  updateProfile(input: Partial<Pick<AccountProfile, "display_name" | "language" | "hsk_level">>, signal?: AbortSignal): Promise<Result<{ readonly ok: true }>>;
  deleteAccount(input: { password: string; confirmEmail: string; confirmation: "DELETE" }, signal?: AbortSignal): Promise<Result<void>>;
}

// -- LEARNING --------------------------------------------------------------

export interface LessonReference {
  readonly id: CanonicalLessonId | LegacyLessonId;
  readonly curriculumVersion?: number;
  readonly level?: number;
}

export type ApiQuery = Readonly<Record<string, string | number | boolean | undefined>>;

/**
 * SOY v1 adapter surface. Methods preserve the Worker response envelope in
 * `Result<JsonValue>`; route-specific codecs can narrow values without
 * flattening `{ sessions }`, `{ certificates }`, or other server envelopes.
 * No client-side lesson index or synthetic session conversion is implied.
 */
export interface LearningPort {
  getCurriculumWords(query?: ApiQuery, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getLessonWords(input: { readonly level: number; readonly lessonId: string; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getProgress(input: { readonly level: number; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getProgressPage?(input: { readonly level: number; readonly cursor?: string; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getProgressSummary?(input: { readonly level: number; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  saveProgress(input: { readonly level: number; readonly word_id: string; readonly state: "NOT_STARTED" | "LEARNING"; readonly expected_revision: number }, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getSession(query?: ApiQuery, signal?: AbortSignal): Promise<Result<JsonValue>>;
  saveSession(input: JsonValue, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getRetention(input: { readonly level: number; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getRecovery(input: { readonly level: number; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  assignRecovery(input: { readonly level: number }, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getRecoveryAssignment(input: { readonly lessonId: string; readonly level: number; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getWritingPractice(query: { readonly session_id: string; readonly word_id?: string; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  createWritingPractice(input: JsonValue, signal?: AbortSignal): Promise<Result<JsonValue>>;
  submitWritingAttempt(input: JsonValue, signal?: AbortSignal): Promise<Result<JsonValue>>;
  startAssessment(input: { readonly level: number; readonly lesson_id: string; readonly kind: "initial" | "delayed"; readonly idempotency_key: string; readonly language?: Locale }, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getAssessment(input: { readonly attempt_id: string; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  saveAssessment(input: JsonValue, signal?: AbortSignal): Promise<Result<JsonValue>>;
  submitAssessment(input: { readonly attempt_id: string; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  startFinalExam(input: { readonly level: number; readonly language: Locale; readonly idempotency_key: string }, signal?: AbortSignal): Promise<Result<JsonValue>>;
  getFinalExam(input: { readonly attempt_id: string; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  saveFinalExamAnswer(input: JsonValue, signal?: AbortSignal): Promise<Result<JsonValue>>;
  submitFinalExam(input: { readonly attempt_id: string; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getCourseCertificates(signal?: AbortSignal): Promise<Result<JsonValue>>;
  getCourseCertificate(input: { readonly verification_id: string; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getCertificationRequirements(input: { readonly level: number; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  getSlmCertificates(signal?: AbortSignal): Promise<Result<JsonValue>>;
  getSlmCertificate(input: { readonly certificateId: string; readonly signal?: AbortSignal }): Promise<Result<JsonValue>>;
  issueSlmCertificate(input: { readonly exam_id: string; readonly first_name: string; readonly last_name: string; readonly confirm: true }, signal?: AbortSignal): Promise<Result<JsonValue>>;
}

/** Assessment subset of the Worker-backed LearningPort. */
export type AssessmentPort = Pick<LearningPort,
  "startAssessment" | "getAssessment" | "saveAssessment" | "submitAssessment" | "startFinalExam" | "getFinalExam" | "saveFinalExamAnswer" | "submitFinalExam"
>;

// -- UNIVERSITIES ----------------------------------------------------------

export interface UniversitySearch {
  readonly q?: string;
  readonly program_ref?: string;
  readonly country?: string;
  readonly province?: string;
  readonly city?: string;
  readonly program_type?: string;
  readonly academic_field?: string;
  readonly major?: string;
  readonly language?: string;
  readonly duration_years?: string;
  readonly currency?: string;
  readonly fee_period?: string;
  readonly sort?: "tuition_asc" | "quality_desc" | "intake_asc" | "eligibility" | "popularity" | "price_asc" | "price_desc";
  readonly max_tuition?: string;
  readonly min_annual_tuition?: string;
  readonly max_annual_tuition?: string;
  readonly intake?: string;
  readonly scholarship?: string;
  readonly admission_status?: string;
  readonly hsk_requirement?: "specified" | "not_required" | "unknown";
  readonly csca_requirement?: "specified" | "not_required" | "unknown";
  readonly ielts_requirement?: "specified" | "not_required" | "unknown";
  readonly toefl_requirement?: "specified" | "not_required" | "unknown";
  readonly duolingo_requirement?: "specified" | "not_required" | "unknown";
  readonly gpa_requirement?: "specified" | "not_required" | "unknown";
  readonly age_requirement?: "specified" | "not_required" | "unknown";
  readonly cursor?: number;
  readonly limit?: number;
}

export interface UniversityInquiry {
  readonly public_id: string;
  readonly program_ref: string;
  readonly message?: string;
  /** No payment fields or sensitive document uploads are part of this contract. */
}

export interface UniversitiesPort {
  search(input: UniversitySearch, signal?: AbortSignal): Promise<Result<SoyUniversitySearchResponse>>;
  listFavorites(signal?: AbortSignal): Promise<Result<SoyUniversityFavoritesResponse>>;
  addFavorite(input: { readonly public_id: string; readonly program_ref?: string }, signal?: AbortSignal): Promise<Result<void>>;
  removeFavorite(input: { readonly public_id: string; readonly program_ref?: string }, signal?: AbortSignal): Promise<Result<void>>;
  listApplications(signal?: AbortSignal): Promise<Result<SoyUniversityApplicationsResponse>>;
  submitInquiry(input: SoyUniversityApplicationRequest, signal?: AbortSignal): Promise<Result<SoyUniversityApplicationResponse>>;
}

// -- AUDIO (GATED) ---------------------------------------------------------

export type AudioGate = "disabled" | "approved";

export type AudioLevel = 1 | 2 | 3 | 4;
export type AudioLanguage = "zh" | "cmn";
export type AudioPronunciationType = "lexical" | "contextual";

/** A server-published row; the client never derives storage keys or object URLs. */
export interface ApprovedAudioManifestEntry {
  readonly word_id: WordId;
  readonly language: AudioLanguage;
  readonly pronunciation_type: AudioPronunciationType;
  readonly sha256: string;
  readonly bytes: number;
  readonly media_type: "audio/mpeg" | "audio/mp4" | "audio/ogg" | "audio/wav" | "audio/webm";
  readonly url: string;
}

export type AudioManifestQuery =
  | { readonly level: AudioLevel; readonly word_id: WordId }
  | { readonly level: AudioLevel; readonly lesson_id: string };

/** Non-graded listening material. The transcript is the original prompt. */
export interface ListeningPracticeEntry {
  readonly asset_id: string;
  readonly kind: "sentence" | "character";
  readonly text: string;
  readonly word_ids: readonly WordId[];
  readonly character_codepoints: readonly string[];
  readonly sha256: string;
  readonly bytes: number;
  readonly media_type: "audio/mpeg";
  readonly url: string;
}

export interface ListeningPracticePage {
  readonly entries: readonly ListeningPracticeEntry[];
  readonly next_cursor: string | null;
}

export interface AudioPort {
  readonly gate: AudioGate;
  /** Synchronous visibility check backed only by the authenticated manifest cache. */
  canPlay(wordId: WordId, level: AudioLevel): boolean;
  loadManifest(query: AudioManifestQuery, signal?: AbortSignal): Promise<Result<readonly ApprovedAudioManifestEntry[]>>;
  /** Returns the server-authorized direct stream URL; it is not a storage URL or grant. */
  requestPlayback(wordId: WordId, level: AudioLevel, signal?: AbortSignal): Promise<Result<ApprovedAudioManifestEntry>>;
  loadListeningPractice?(query: AudioManifestQuery & { readonly cursor?: string }, signal?: AbortSignal): Promise<Result<ListeningPracticePage>>;
  loadListeningCharacters?(cursor?: string, signal?: AbortSignal): Promise<Result<ListeningPracticePage>>;
}

// -- SHARED FEATURE DEPENDENCIES ------------------------------------------

export interface FeatureDependencies {
  readonly api: ApiClient;
  readonly account: AccountPort;
  readonly learning: LearningPort;
  readonly universities: UniversitiesPort;
  readonly audio: AudioPort;
  readonly locale: Locale;
  readonly reportError: (error: ApiError) => void;
}

export const API_ROUTE_FAMILIES = {
  health: ["GET /api/v1/health"],
  auth: [
    "POST /api/v1/auth/register", "POST /api/v1/auth/login",
    "POST /api/v1/auth/logout", "POST /api/v1/auth/renew",
    "GET /api/v1/auth/verify", "POST /api/v1/auth/resend-verification",
    "POST /api/v1/auth/request-reset", "POST /api/v1/auth/reset",
    "POST /api/v1/me/email-change", "POST /api/v1/auth/email-change/verify",
  ],
  account: ["GET|PUT /api/v1/me", "DELETE /api/v1/account", "GET /api/v1/me/streak", "PUT /api/v1/me/timezone"],
  onboarding: ["/api/v1/onboarding", "/api/v1/placement"],
  learning: [
    "/api/v1/progress", "/api/v1/learning/*", "/api/v1/exams", "/api/v1/curriculum/words",
    "/api/v1/slm/lesson-words", "/api/v1/slm/progress",
    "/api/v1/me/roadmap", "/api/v1/slm/sessions", "/api/v1/slm/retention",
    "/api/v1/slm/recovery", "/api/v1/slm/writing-practice",
    "/api/v1/slm/writing-attempts", "/api/v1/slm/assessments",
    "/api/v1/slm/assessment", "/api/v1/slm/assessment/submit",
    "/api/v1/slm/final-exams", "/api/v1/slm/certificates",
  ],
  audio: ["GET /api/v1/slm/audio-manifest", "GET /api/v1/slm/audio/{level}/{word_id}"],
  universities: [
    "GET /api/v1/universities", "/api/v1/university-favorites",
    "/api/v1/university-applications", "/api/v1/university-program-photos/*",
  ],
  certificates: ["/api/v1/me/certificates", "/api/v1/me/certification-requirements"],
  gatedAssessment: ["/api/v1/slm/assessment-v2/*", "/api/v1/examinations/*"],
} as const;
