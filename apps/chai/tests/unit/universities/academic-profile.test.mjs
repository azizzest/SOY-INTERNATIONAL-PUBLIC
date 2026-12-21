import test from "node:test";
import assert from "node:assert/strict";
import {
  academicProfileCandidate,
  buildAcademicProfile,
  decodeAcademicProfile,
  decodeEligibilityResult,
  decodePersonalizedMatch,
  decodeRecommendationNotice,
} from "../../../src/features/universities/academic-profile.mjs";

const emptyProfile = { education: { highest_completed: "" }, gpa: null, exams: { hsk: [], ielts: [], toefl: [], duolingo: [], csca: [] }, budget: null, preferences: { fields: [], majors: [] } };

test("academic profile decoder accepts the Worker DTO and rejects malformed bounded values", () => {
  assert.deepEqual(decodeAcademicProfile(emptyProfile), emptyProfile);
  assert.throws(() => decodeAcademicProfile({ ...emptyProfile, budget: { amount: -1, currency: "CNY", fee_period: "annual" } }));
  assert.throws(() => decodeAcademicProfile({ ...emptyProfile, gpa: { score: 4.5, scale_id: "4", label: "4 point", min: 0, max: 4 } }));
});

test("profile builder validates entries while preserving untouched historical exam attempts", () => {
  const previous = decodeAcademicProfile({ ...emptyProfile, exams: { ...emptyProfile.exams, ielts: [{ score: 7, test_version: "academic", taken_at: "2025-01-02" }, { score: 6.5, test_version: "academic", taken_at: "2024-01-02" }] } });
  const built = buildAcademicProfile({ highest_completed: "bachelor", ielts_score: "8", ielts_test_version: "academic", ielts_taken_at: "2026-01-03" }, previous);
  assert.equal(built.ok, true);
  assert.deepEqual(built.profile.exams.ielts.map((attempt) => attempt.score), [8, 6.5]);
  assert.deepEqual(built.profile.exams.hsk, []);
  assert.equal(buildAcademicProfile({ gpa_score: "4", gpa_scale_id: "4", gpa_scale_min: "0", gpa_scale_max: "3.5" }).ok, false);
});

test("eligibility candidate mirrors the verified projection and excludes profile-only data", () => {
  const profile = decodeAcademicProfile({
    ...emptyProfile,
    education: { highest_completed: "bachelor" },
    budget: { amount: 20000, currency: "CNY", fee_period: "annual" },
    preferences: { fields: ["engineering"], majors: ["civil"] },
    exams: { ...emptyProfile.exams, hsk: [{ level: 5, score: 220, test_version: "3.0", taken_at: "2025-01-01" }] },
  });
  const candidate = academicProfileCandidate(profile);
  assert.equal(candidate.hsk_level, 5);
  assert.equal(candidate.hsk_test_version, "3.0");
  assert.deepEqual(candidate.documents, []);
  assert.equal("budget" in candidate, false);
  assert.equal("preferences" in candidate, false);
  assert.equal("age" in candidate, false);
});

test("eligibility is server-decided and unknown remains unknown without probability", () => {
  const result = decodeEligibilityResult({ result: { status: "unknown", checks: [{ requirement_type: "gpa", status: "unknown", reason: "profile_missing" }], admission_probability: null } });
  assert.equal(result.status, "unknown");
  assert.equal(result.admission_probability, null);
  assert.throws(() => decodeEligibilityResult({ result: { status: "eligible", checks: [], admission_probability: 0.9 } }));
  assert.equal(decodePersonalizedMatch({ status: "insufficient_information", budget_status: "unknown", preference_status: "unknown", checks: [], admission_probability: null, probability_status: "insufficient_data" }).status, "insufficient_information");
});

test("recommendation notice only exposes the two documented Worker values", () => {
  assert.equal(decodeRecommendationNotice("academic_profile_not_saved"), "academic_profile_not_saved");
  assert.equal(decodeRecommendationNotice("profile_match_not_admission_probability"), "profile_match_not_admission_probability");
  assert.equal(decodeRecommendationNotice("arbitrary_private_message"), null);
});
