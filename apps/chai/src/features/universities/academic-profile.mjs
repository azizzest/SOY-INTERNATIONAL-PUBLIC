const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : null;
const text = (value, max = 120) => typeof value === "string" ? value.trim().slice(0, max) : "";
const number = (value, min, max) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) && Number(value) >= min && Number(value) <= max ? Number(value) : null;
const date = (value) => {
  const candidate = text(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return "";
  const parsed = new Date(`${candidate}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === candidate ? candidate : "";
};
const list = (value, max = 30) => Array.isArray(value) ? [...new Set(value.filter((item) => typeof item === "string").map((item) => item.trim().slice(0, 120)).filter(Boolean))].slice(0, max) : [];
const tests = ["hsk", "ielts", "toefl", "duolingo", "csca"];
const ruleTypes = new Set(["hsk", "csca", "ielts", "toefl", "duolingo", "gpa", "age", "language", "documents"]);
const ruleStatuses = new Set(["pass", "fail", "unknown"]);
const matchStatuses = new Set(["eligible", "ineligible", "insufficient_information"]);

function decodeAttempt(value, type) {
  const attempt = object(value);
  if (!attempt) throw new TypeError("Invalid academic-profile exam attempt");
  const test_version = text(attempt.test_version, 80);
  const taken_at = date(attempt.taken_at);
  if (!test_version || !taken_at) throw new TypeError("Invalid academic-profile exam attempt");
  if (type === "hsk") {
    const level = number(attempt.level, 1, 9);
    const score = attempt.score === null ? null : number(attempt.score, 0, 3000);
    if (level === null || (attempt.score !== null && score === null)) throw new TypeError("Invalid academic-profile HSK attempt");
    return { level, test_version, taken_at, score };
  }
  const score = attempt.score === null ? null : number(attempt.score, 0, 1000);
  const subjects = type === "csca" ? list(attempt.subjects, 20) : [];
  if ((attempt.score !== null && score === null) || (score === null && !subjects.length)) throw new TypeError("Invalid academic-profile exam attempt");
  return { score, test_version, taken_at, ...(type === "csca" ? { subjects } : {}) };
}

export function decodeAcademicProfile(value) {
  const profile = object(value);
  if (!profile) throw new TypeError("Invalid academic profile");
  const education = object(profile.education) || {};
  const educationResult = { highest_completed: text(education.highest_completed, 100) };
  let gpa = null;
  if (profile.gpa !== null) {
    const g = object(profile.gpa);
    if (!g) throw new TypeError("Invalid academic profile GPA");
    const score = number(g.score, 0, 1000), min = number(g.min, 0, 1000), max = number(g.max, 0, 1000), scale_id = text(g.scale_id, 80);
    if (score === null || min === null || max === null || min >= max || score < min || score > max || !scale_id) throw new TypeError("Invalid academic profile GPA");
    gpa = { score, scale_id, label: text(g.label, 100), min, max };
  }
  const examsValue = object(profile.exams) || {};
  const exams = Object.fromEntries(tests.map((type) => {
    const attempts = examsValue[type] ?? [];
    if (!Array.isArray(attempts) || attempts.length > 20) throw new TypeError("Invalid academic profile exams");
    return [type, attempts.map((attempt) => decodeAttempt(attempt, type))];
  }));
  let budget = null;
  if (profile.budget !== null) {
    const b = object(profile.budget);
    const amount = number(b?.amount, 0, 1_000_000_000);
    const currency = text(b?.currency, 3).toUpperCase();
    const fee_period = text(b?.fee_period, 80);
    if (amount === null || !/^[A-Z]{3}$/.test(currency) || !fee_period) throw new TypeError("Invalid academic profile budget");
    budget = { amount, currency, fee_period };
  }
  const preferences = object(profile.preferences) || {};
  return { education: educationResult, gpa, exams, budget, preferences: { fields: list(preferences.fields), majors: list(preferences.majors) } };
}

function readAttempt(values, type) {
  const fields = type === "hsk" ? [`${type}_level`, `${type}_score`, `${type}_test_version`, `${type}_taken_at`]
    : type === "csca" ? [`${type}_score`, `${type}_subjects`, `${type}_test_version`, `${type}_taken_at`]
      : [`${type}_score`, `${type}_test_version`, `${type}_taken_at`];
  if (!fields.some((field) => text(values[field]))) return { value: null, error: null };
  const test_version = text(values[`${type}_test_version`], 80);
  const taken_at = date(values[`${type}_taken_at`]);
  if (!test_version || !taken_at) return { value: null, error: `${type}_incomplete` };
  if (type === "hsk") {
    const level = number(values.hsk_level, 1, 9);
    const score = text(values.hsk_score) ? number(values.hsk_score, 0, 3000) : null;
    if (level === null || (text(values.hsk_score) && score === null)) return { value: null, error: "hsk_invalid" };
    return { value: { level, score, test_version, taken_at }, error: null };
  }
  const score = text(values[`${type}_score`]) ? number(values[`${type}_score`], 0, 1000) : null;
  const subjects = type === "csca" ? [...new Set(text(values.csca_subjects, 1000).split(",").map((item) => item.trim()).filter(Boolean))].slice(0, 20) : [];
  if ((text(values[`${type}_score`]) && score === null) || (type !== "csca" && score === null) || (type === "csca" && score === null && !subjects.length)) return { value: null, error: `${type}_invalid` };
  return { value: { score, test_version, taken_at, ...(type === "csca" ? { subjects } : {}) }, error: null };
}

export function buildAcademicProfile(values, existingProfile = null) {
  const gpaKeys = ["gpa_score", "gpa_scale_id", "gpa_scale_min", "gpa_scale_max"];
  const gpaHasValues = gpaKeys.some((key) => text(values[key])) || text(values.gpa_scale_label);
  let gpa = null;
  if (gpaHasValues) {
    const score = number(values.gpa_score, 0, 1000), min = number(values.gpa_scale_min, 0, 1000), max = number(values.gpa_scale_max, 0, 1000), scale_id = text(values.gpa_scale_id, 80);
    if (score === null || min === null || max === null || min >= max || score < min || score > max || !scale_id) return { ok: false, error: "gpa_invalid" };
    gpa = { score, scale_id, label: text(values.gpa_scale_label, 100), min, max };
  }
  const oldExams = existingProfile?.exams || {};
  const exams = {};
  for (const type of tests) {
    const result = readAttempt(values, type);
    if (result.error) return { ok: false, error: result.error };
    const previous = Array.isArray(oldExams[type]) ? [...oldExams[type]] : [];
    if (!result.value) { exams[type] = previous; continue; }
    const latestIndex = previous.reduce((best, item, index, all) => item.taken_at > (all[best]?.taken_at || "") ? index : best, 0);
    if (previous.length) previous[latestIndex] = result.value;
    else previous.push(result.value);
    exams[type] = previous.slice(0, 20);
  }
  const budgetFields = ["budget_amount", "budget_currency", "budget_fee_period"];
  const budgetHasValues = budgetFields.some((key) => text(values[key]));
  let budget = null;
  if (budgetHasValues) {
    const amount = number(values.budget_amount, 0, 1_000_000_000), currency = text(values.budget_currency, 3).toUpperCase(), fee_period = text(values.budget_fee_period, 80);
    if (amount === null || !/^[A-Z]{3}$/.test(currency) || !fee_period) return { ok: false, error: "budget_invalid" };
    budget = { amount, currency, fee_period };
  }
  const csv = (value) => [...new Set(text(value, 4000).split(",").map((item) => item.trim()).filter(Boolean))].slice(0, 30);
  return { ok: true, profile: { education: { highest_completed: text(values.highest_completed, 100) }, gpa, exams, budget, preferences: { fields: csv(values.preferred_fields), majors: csv(values.preferred_majors) } } };
}

export function academicProfileCandidate(profile) {
  const latest = (type) => [...(profile.exams[type] || [])].sort((a, b) => b.taken_at.localeCompare(a.taken_at))[0] || null;
  const hsk = latest("hsk"), gpa = profile.gpa;
  const candidateTests = Object.fromEntries(["ielts", "toefl", "duolingo", "csca"].map((type) => [type, latest(type)]));
  return {
    hsk_level: hsk?.level ?? null,
    hsk_test_version: hsk?.test_version || "",
    gpa: gpa?.score ?? null,
    gpa_scale_id: gpa?.scale_id || "",
    gpa_scale_min: gpa?.min ?? null,
    gpa_scale_max: gpa?.max ?? null,
    tests: candidateTests,
    documents: [],
  };
}

export function decodeEligibilityResult(input) {
  const payload = object(input), result = object(payload?.result);
  if (!result || !["eligible", "ineligible", "unknown"].includes(result.status) || !Array.isArray(result.checks) || result.admission_probability !== null) throw new TypeError("Invalid university eligibility response");
  const checks = result.checks.map((item) => {
    const check = object(item);
    if (!check || !ruleStatuses.has(check.status) || !ruleTypes.has(check.requirement_type) || !text(check.reason, 100)) throw new TypeError("Invalid university eligibility check");
    return { requirement_type: text(check.requirement_type, 60), status: check.status, reason: text(check.reason, 100) };
  });
  return { status: result.status, checks, admission_probability: null };
}

export function decodePersonalizedMatch(input) {
  if (input === null || input === undefined) return null;
  const value = object(input);
  if (!value || !matchStatuses.has(value.status) || !["within_budget", "not_provided", "unknown", "incomparable", "over_budget"].includes(value.budget_status) || !["not_requested", "matched", "not_matched", "unknown"].includes(value.preference_status) || !Array.isArray(value.checks) || value.admission_probability !== null || value.probability_status !== "insufficient_data") throw new TypeError("Invalid personalized university match");
  const checks = value.checks.map((check) => {
    const item = object(check);
    if (!item || !ruleStatuses.has(item.status) || !ruleTypes.has(item.requirement_type) || !text(item.reason, 100)) throw new TypeError("Invalid personalized university check");
    return { requirement_type: text(item.requirement_type, 60), status: item.status, reason: text(item.reason, 100) };
  });
  return { status: value.status, budget_status: value.budget_status, preference_status: value.preference_status, checks, admission_probability: null, probability_status: value.probability_status };
}

export function decodeRecommendationNotice(value) {
  return ["academic_profile_not_saved", "profile_match_not_admission_probability"].includes(value) ? value : null;
}

export function decodeAcademicProfileEnvelope(input) {
  const value = object(input);
  if (!value || !Number.isSafeInteger(value.revision) || value.revision < 0) throw new TypeError("Invalid academic profile response");
  return {
    profile: value.profile === null ? null : decodeAcademicProfile(value.profile),
    revision: value.revision,
    updated_at: value.updated_at === null || value.updated_at === undefined ? null : text(value.updated_at, 50) || null,
  };
}

export function decodeAcademicProfileDelete(input) {
  const value = object(input);
  if (!value || value.ok !== true || value.revision !== 0) throw new TypeError("Invalid academic profile deletion response");
  return { ok: true, revision: 0 };
}
