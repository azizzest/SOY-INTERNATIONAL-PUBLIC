export interface AcademicExamAttemptV1 {
  readonly level?: number;
  readonly score: number | null;
  readonly test_version: string;
  readonly taken_at: string;
  readonly subjects?: readonly string[];
}
export interface AcademicProfileV1 {
  readonly education: { readonly highest_completed: string };
  readonly gpa: { readonly score: number; readonly scale_id: string; readonly label: string; readonly min: number; readonly max: number } | null;
  readonly exams: { readonly hsk: readonly AcademicExamAttemptV1[]; readonly ielts: readonly AcademicExamAttemptV1[]; readonly toefl: readonly AcademicExamAttemptV1[]; readonly duolingo: readonly AcademicExamAttemptV1[]; readonly csca: readonly AcademicExamAttemptV1[] };
  readonly budget: { readonly amount: number; readonly currency: string; readonly fee_period: string } | null;
  readonly preferences: { readonly fields: readonly string[]; readonly majors: readonly string[] };
}
export interface AcademicProfileEnvelopeV1 { readonly profile: AcademicProfileV1 | null; readonly revision: number; readonly updated_at: string | null; }
export interface EligibilityCheckV1 { readonly requirement_type: string; readonly status: "pass" | "fail" | "unknown"; readonly reason: string; }
export interface EligibilityResultV1 { readonly status: "eligible" | "ineligible" | "unknown"; readonly checks: readonly EligibilityCheckV1[]; readonly admission_probability: null; }
export interface PersonalizedMatchV1 {
  readonly status: "eligible" | "ineligible" | "insufficient_information";
  readonly budget_status: "within_budget" | "not_provided" | "unknown" | "incomparable" | "over_budget";
  readonly preference_status: "not_requested" | "matched" | "not_matched" | "unknown";
  readonly checks: readonly EligibilityCheckV1[];
  readonly admission_probability: null;
  readonly probability_status: "insufficient_data";
}
export type RecommendationNoticeV1 = "academic_profile_not_saved" | "profile_match_not_admission_probability";
export function decodeAcademicProfile(value: unknown): AcademicProfileV1;
export function buildAcademicProfile(values: Record<string, unknown>, existingProfile?: AcademicProfileV1 | null): { ok: true; profile: AcademicProfileV1 } | { ok: false; error: string };
export function academicProfileCandidate(profile: AcademicProfileV1): Record<string, unknown>;
export function decodeEligibilityResult(input: unknown): EligibilityResultV1;
export function decodePersonalizedMatch(input: unknown): PersonalizedMatchV1 | null;
export function decodeRecommendationNotice(value: unknown): RecommendationNoticeV1 | null;
export function decodeAcademicProfileEnvelope(input: unknown): AcademicProfileEnvelopeV1;
export function decodeAcademicProfileDelete(input: unknown): { ok: true; revision: 0 };
