const TESTS = Object.freeze(['hsk', 'ielts', 'toefl', 'duolingo', 'csca']);
const cleanText = (value, max = 120) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const number = (value, min, max) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= min && Number(value) <= max ? Number(value) : null;
const validDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value ? value : '';
};
const list = (value, max = 30) => Array.isArray(value) ? [...new Set(value.filter(item => typeof item === 'string').map(item => item.trim().slice(0, 120)).filter(Boolean))].slice(0, max) : [];

// Only academic and preference fields are accepted. Account identifiers,
// admission outcomes, source references and university names are never stored here.
export function validateAcademicProfile(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const education = value.education && typeof value.education === 'object' ? value.education : {};
  const gpaValue = value.gpa && typeof value.gpa === 'object' ? value.gpa : null;
  let gpa = null;
  if (gpaValue && (gpaValue.score !== '' && gpaValue.score !== null && gpaValue.score !== undefined || gpaValue.scale_id || gpaValue.label)) {
    const score = number(gpaValue.score, 0, 1000), min = number(gpaValue.min, 0, 1000), max = number(gpaValue.max, 0, 1000);
    const scaleId = cleanText(gpaValue.scale_id, 80);
    if (score === null || min === null || max === null || min >= max || score < min || score > max || !scaleId) return null;
    gpa = { score, scale_id: scaleId, label: cleanText(gpaValue.label, 100), min, max };
  }
  const examsValue = value.exams && typeof value.exams === 'object' && !Array.isArray(value.exams) ? value.exams : {};
  const exams = {};
  for (const type of TESTS) {
    const attempts = Array.isArray(examsValue[type]) ? examsValue[type] : [];
    if (attempts.length > 20) return null;
    exams[type] = attempts.map(attempt => {
      if (!attempt || typeof attempt !== 'object' || Array.isArray(attempt)) return null;
      const version = cleanText(attempt.test_version, 80), takenAt = validDate(attempt.taken_at);
      if (!version || !takenAt) return null;
      if (type === 'hsk') {
        const level = number(attempt.level, 1, 9);
        if (level === null) return null;
        const score = attempt.score === '' || attempt.score === null || attempt.score === undefined ? null : number(attempt.score, 0, 3000);
        if (attempt.score !== '' && attempt.score !== null && attempt.score !== undefined && score === null) return null;
        return { level, test_version: version, taken_at: takenAt, score };
      }
      const score = attempt.score === '' || attempt.score === null || attempt.score === undefined ? null : number(attempt.score, 0, 1000);
      const subjects = type === 'csca' ? list(attempt.subjects, 20) : [];
      if (score === null && !subjects.length) return null;
      return { score, test_version: version, taken_at: takenAt, ...(type === 'csca' ? { subjects } : {}) };
    });
    if (exams[type].some(attempt => attempt === null)) return null;
  }
  const budgetValue = value.budget && typeof value.budget === 'object' ? value.budget : null;
  let budget = null;
  if (budgetValue && (budgetValue.amount !== '' && budgetValue.amount !== null && budgetValue.amount !== undefined || budgetValue.currency || budgetValue.fee_period)) {
    const amount = number(budgetValue.amount, 0, 1_000_000_000);
    const currency = cleanText(budgetValue.currency, 3).toUpperCase();
    const feePeriod = cleanText(budgetValue.fee_period, 80);
    if (amount === null || !/^[A-Z]{3}$/.test(currency) || !feePeriod) return null;
    budget = { amount, currency, fee_period: feePeriod };
  }
  const preferencesValue = value.preferences && typeof value.preferences === 'object' ? value.preferences : {};
  return {
    education: { highest_completed: cleanText(education.highest_completed, 100) },
    gpa,
    exams,
    budget,
    preferences: { fields: list(preferencesValue.fields), majors: list(preferencesValue.majors) }
  };
}

export function academicProfileCandidate(profile) {
  const exams = profile?.exams || {};
  const latest = type => [...(exams[type] || [])].sort((a, b) => b.taken_at.localeCompare(a.taken_at))[0] || null;
  const hsk = latest('hsk'), gpa = profile?.gpa || null, tests = {};
  for (const type of ['ielts', 'toefl', 'duolingo', 'csca']) tests[type] = latest(type);
  return {
    hsk_level: hsk?.level ?? null, hsk_test_version: hsk?.test_version || '',
    gpa: gpa?.score ?? null, gpa_scale_id: gpa?.scale_id || '', gpa_scale_min: gpa?.min ?? null, gpa_scale_max: gpa?.max ?? null,
    tests, documents: []
  };
}
