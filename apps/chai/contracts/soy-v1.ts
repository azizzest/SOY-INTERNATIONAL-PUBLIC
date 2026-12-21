/** Verified wire contracts for the SOY API surface used by CHAI CORE.
 * Source: workers/soyint-api/src/index.js and test/router_security.mjs at
 * handover source baseline ba6f77ae1639832d6d3be56ca8c8662192a97266.
 * Only confirmed routes are represented here; feature owners add codecs after
 * checking their corresponding handler and tests.
 */

import type { JsonValue, Locale } from "./core";

export interface SoyApiError {
  readonly error: string;
  readonly fields?: readonly string[];
}

export interface SoyUser {
  readonly id: string;
  readonly email: string;
  readonly display_name: string;
  readonly language: Locale;
  readonly hsk_level: "1" | "2" | "3" | "4";
  readonly verified: boolean;
}

export type OnboardingStatus =
  | "pending"
  | "test_pending"
  | "test_in_progress"
  | "test_complete"
  | "completed";

export interface SoyOnboardingSummary {
  readonly status: OnboardingStatus;
  readonly required: boolean;
}

/** GET /api/v1/me. csrf_token is retained in memory only by the client. */
export interface SoyMeResponse {
  readonly user: SoyUser;
  readonly onboarding: SoyOnboardingSummary;
  readonly csrf_token: string;
  readonly renewal_due: boolean;
}

/** POST /api/v1/auth/login. Cookie is Set-Cookie, never exposed to JS. */
export interface SoyLoginRequest {
  readonly [key: string]: string | boolean | undefined;
  readonly email: string;
  readonly password: string;
  readonly rememberMe?: boolean;
}

export interface SoyLoginResponse {
  readonly ok: true;
  readonly verified: boolean;
  readonly onboarding_required: boolean;
  readonly csrf_token: string;
  readonly user_id: string;
}

/** POST /api/v1/auth/register. Version strings are supplied by approved terms UI/config. */
export interface SoyRegisterRequest {
  readonly [key: string]: string | boolean | undefined;
  readonly email: string;
  readonly password: string;
  readonly displayName?: string;
  readonly ageConfirmed: true;
  readonly termsAccepted: true;
  readonly privacyAcknowledged: true;
  readonly termsVersion: string;
  readonly privacyVersion: string;
}

export interface SoyRegisterResponse {
  readonly ok: true;
  readonly verification_required: true;
}

/** PUT /api/v1/me */
export interface SoyUpdateMeRequest {
  readonly display_name?: string;
  readonly language?: Locale;
  readonly hsk_level?: "1" | "2" | "3" | "4";
}

export interface SoyOkResponse {
  readonly ok: true;
}

/** POST /api/v1/auth/renew */
export interface SoyRenewResponse {
  readonly renewed: boolean;
}

export type SoyLessonSection = "hanzi_translation" | "pinyin_hanzi" | "independent_writing";

/** GET /api/v1/slm/sessions row; answers are server-decoded JSON. */
export interface SoyLearningSession {
  readonly id: string;
  readonly client_key: string;
  readonly level: 1 | 2 | 3 | 4;
  readonly lesson_id: string;
  readonly current_word_id: string | null;
  readonly section: SoyLessonSection | null;
  readonly question_position: number;
  readonly answers: readonly JsonValue[];
  readonly status: "in_progress" | "completed";
  readonly revision: number;
  readonly created_at: number;
  readonly updated_at: number;
}

/** PUT /api/v1/slm/sessions */
export interface SoySaveLearningSessionRequest {
  readonly client_key: string;
  readonly level: 1 | 2 | 3 | 4;
  readonly lesson_id: string;
  readonly current_word_id?: string | null;
  readonly section?: SoyLessonSection | null;
  readonly question_position: number;
  readonly answers: readonly JsonValue[];
  readonly expected_revision: number;
}

export interface SoySaveLearningSessionResponse extends SoyOkResponse {
  readonly id?: string;
  readonly revision: number;
  readonly updated_at: number;
}

export interface SoyAssessmentStartRequest {
  readonly level: 1 | 2 | 3 | 4;
  readonly lesson_id: string;
  readonly kind: "initial" | "delayed";
  readonly idempotency_key: string;
  readonly language?: Locale;
}

export interface SoyAssessmentQuestion {
  readonly word_id: string;
  readonly prompt: string;
  readonly meaning?: string;
  readonly options?: readonly string[];
  readonly writing_cells?: number;
}

export interface SoyAssessmentView {
  readonly attempt_id: string;
  readonly kind: "initial" | "delayed";
  readonly lesson_id: string;
  readonly level: number;
  readonly status: "in_progress" | "submitted";
  readonly section: SoyLessonSection;
  readonly question_position: number;
  readonly revision: number;
  readonly questions: Readonly<Record<SoyLessonSection, readonly SoyAssessmentQuestion[]>>;
  readonly answers: JsonValue;
  readonly result: null | {
    readonly passed: boolean;
    readonly score: JsonValue;
    readonly word_labels: readonly JsonValue[];
    readonly completed_at: number;
  };
}

export interface SoyAssessmentAnswerRequest {
  readonly attempt_id: string;
  readonly expected_revision: number;
  readonly section: SoyLessonSection;
  readonly word_id: string;
  readonly answer: JsonValue;
  readonly question_position?: number;
}

export interface SoyAssessmentSubmitRequest { readonly attempt_id: string }

export interface SoyAssessmentSubmitResponse {
  readonly attempt_id: string;
  readonly passed: boolean;
  readonly score: JsonValue;
  readonly word_labels: readonly JsonValue[];
  readonly completed_at: number;
  readonly duplicate?: boolean;
}

export interface SoySlmProgressRow {
  readonly level: number;
  readonly word_id: string;
  readonly state: "NOT_STARTED" | "LEARNING" | "MASTERED" | "NEEDS_REVIEW";
  readonly revision: number;
  readonly updated_at: number;
}

export interface SoySlmProgressResponse { readonly progress: readonly SoySlmProgressRow[] }

export interface SoySaveSlmProgressRequest {
  readonly level: 1 | 2 | 3 | 4;
  readonly word_id: string;
  /** Writes may request only NOT_STARTED/LEARNING; mastery is server-authoritative. */
  readonly state: "NOT_STARTED" | "LEARNING";
  readonly expected_revision: number;
}

export interface SoyRevisionResponse extends SoyOkResponse {
  readonly revision: number;
  readonly updated_at: number;
}

export interface SoyLessonWordsResponse { readonly records: readonly JsonValue[] }

export interface SoyUniversityFavorite {
  readonly public_id: string;
  readonly program_ref: string;
  readonly created_at: number;
}

export interface SoyUniversityFavoritesResponse { readonly favorites: readonly SoyUniversityFavorite[] }

export interface SoyUniversityApplicationRequest {
  readonly public_id: string;
  readonly program_ref: string;
  readonly message?: string;
}

export interface SoyUniversityApplicationResponse extends SoyOkResponse {
  readonly application: { readonly id: string; readonly public_id: string; readonly status: string; readonly created_at: number };
  readonly notice: "internal_submission_only";
}

export interface SoyUniversityApplicationsResponse {
  readonly applications: readonly JsonValue[];
}

export interface SoyUniversitySearchResponse {
  readonly records: readonly JsonValue[];
  readonly total: number;
  readonly facets: JsonValue;
  readonly cursor: number;
  readonly limit: number;
  readonly next_cursor: number | null;
  readonly recommendation_notice?: string;
}
