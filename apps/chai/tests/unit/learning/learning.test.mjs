import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  availableAssessmentComponents,
  certificatePresentation,
  createFlashcard,
  createLearningApiV1,
  createLearningService,
  LEARNING_API_ROUTES,
  createWritingAttempt,
  createWritingPracticeSubmission,
  isFourComponentAssessmentAvailable,
  LEARNING_RELEASE_GATES,
  localizedMeaning,
  localizedLessonTitle,
  lessonsForLevel,
  presentAssessmentResult,
  PUBLIC_LESSON_CATALOG,
  RADICALS,
  approvedRadicalExamples,
  radicalExampleStatus,
  validateCurriculum,
  validateRadicalCatalog,
  wordsForLesson,
} from "../../../src/features/learning/index.mjs";

test("public lesson catalog matches its pinned SOY source and keeps active canonical lessons only", () => {
  const sourcePath = new URL("../../../src/features/learning/data/slm-lessons-public.json", import.meta.url);
  const sourceBytes = readFileSync(sourcePath);
  assert.equal(createHash("sha256").update(sourceBytes).digest("hex"), "10e55b5d6e303aa978a28d7fa9b204ca1de4c7c992dffd7b0713774d78ad1aab");
  assert.equal(PUBLIC_LESSON_CATALOG.schema_version, 2);
  assert.equal(PUBLIC_LESSON_CATALOG.active_curriculum_version, 2);
  assert.deepEqual([1, 2, 3, 4].map((level) => lessonsForLevel(level).length), [1, 1, 1, 1]);
  for (const level of [1, 2, 3, 4]) {
    const lessons = lessonsForLevel(level);
    for (const lesson of lessons) {
      assert.match(lesson.lesson_id, new RegExp(`^hsk-${level}-v2-lesson-`));
      assert.ok(lesson.word_ids.length >= 9 && lesson.word_ids.length <= 11);
      assert.notEqual(lesson.lesson_id, "lesson-0");
      for (const locale of ["en", "ru", "tg"]) assert.ok(localizedLessonTitle(lesson, locale));
    }
  }
  assert.deepEqual(lessonsForLevel(5), []);
});

const word = {
  word_id: "canonical-opaque-01", hanzi: "学", pinyin: "xué",
  meanings: { en: "study", ru: "учиться", tg: "омӯхтан" },
  memberships: [
    { level: 1, curriculum_version: 2, lesson_id: "hsk-1-v2-lesson-001" },
    { level: 2, curriculum_version: 2, lesson_id: "hsk-2-v2-lesson-001" },
  ],
};

const catalog = {
  words: [word],
  lessons: [
    { level: 1, curriculum_version: 2, lesson_id: "hsk-1-v2-lesson-001" },
    { level: 2, curriculum_version: 2, lesson_id: "hsk-2-v2-lesson-001" },
  ],
};

test("curriculum helpers preserve opaque IDs, memberships, and locale values", () => {
  assert.equal(validateCurriculum(catalog), catalog);
  assert.deepEqual(wordsForLesson(catalog, { level: 2, lessonId: "hsk-2-v2-lesson-001" }), [word]);
  assert.deepEqual(wordsForLesson(catalog, { level: 5, lessonId: "x" }), []);
  assert.equal(localizedMeaning(word, "en"), "study");
  assert.equal(localizedMeaning(word, "ru"), "учиться");
  assert.equal(localizedMeaning(word, "tg"), "омӯхтан");
  assert.throws(() => localizedMeaning(word, "tj"), /Unsupported/);
});

test("localized meanings read the SOY legacy array DTO and prefer approved values", () => {
  const soyWord = {
    meaning_en: [{ value: "draft gloss" }, { value: "approved gloss", verification_status: "founder_approved" }],
    meaning_ru: [{ value: "учиться" }],
    meaning_tg: [{ value: "омӯхтан" }, { value: "таҳсил кардан" }],
  };
  assert.equal(localizedMeaning(soyWord, "en"), "approved gloss");
  assert.equal(localizedMeaning(soyWord, "ru"), "учиться");
  assert.equal(localizedMeaning(soyWord, "tg"), "омӯхтан");
  assert.equal(localizedMeaning({ meaning_en: [] }, "en"), null);
});

test("curriculum rejects Lesson 0 and unpublished levels without rewriting IDs", () => {
  assert.throws(() => validateCurriculum({ words: [{ ...word, memberships: [{ level: 1, curriculum_version: 2, lesson_id: "lesson-0" }] }], lessons: [] }), /Lesson 0/);
  assert.throws(() => validateCurriculum({ words: [{ ...word, memberships: [{ level: 5, curriculum_version: 2, lesson_id: "private" }] }], lessons: [] }), /HSK 1–4/);
});

test("flashcards retain canonical membership and do not grade recall", () => {
  const card = createFlashcard(word, "ru", "hanzi");
  assert.equal(card.word_id, word.word_id);
  assert.deepEqual(card.level_memberships, word.memberships);
  assert.equal(card.front, "学");
  assert.equal(card.back.meaning, "учиться");
  assert.equal("score" in card, false);
});

test("Listening stays ungraded and outside assessments; four-component remains closed", () => {
  assert.deepEqual(availableAssessmentComponents(1), ["hanzi_translation", "pinyin_hanzi", "independent_writing"]);
  assert.deepEqual(availableAssessmentComponents(2), []);
  assert.equal(LEARNING_RELEASE_GATES.listening, true);
  assert.equal(LEARNING_RELEASE_GATES.fourComponentAssessments, false);
  assert.equal(isFourComponentAssessmentAvailable(), false);
});

test("v2 assessment is rejected before any network call, while v1 uses its exact Worker DTO", async () => {
  const client = makeClient({ ["POST /api/v1/slm/assessments"]: { attempt_id: "a-1", questions: [] } });
  const service = createLearningService(createLearningApiV1(client));
  assert.throws(() => service.startAssessment({ assessment_version: 2, level: 1, lesson_id: "lesson-x" }), /unavailable/);
  assert.equal(client.calls.length, 0);
  const result = await service.startAssessment({ level: 1, lesson_id: "hsk-1-v2-lesson-001", kind: "initial", idempotency_key: "idem-1", score: 100 });
  assert.deepEqual(result, { ok: true, value: { attempt_id: "a-1", questions: [] } });
  assert.equal(client.calls[0].path, "/api/v1/slm/assessments");
  assert.deepEqual(client.calls[0].options.body, { level: 1, lesson_id: "hsk-1-v2-lesson-001", kind: "initial", idempotency_key: "idem-1" });
  assert.equal("score" in client.calls[0].options.body, false);
});

test("lesson words and curriculum pages use separate verified Worker envelopes", async () => {
  const client = makeClient({
    "GET /api/v1/curriculum/words": { records: [{ word_id: word.word_id }], next_cursor: null },
    "GET /api/v1/slm/lesson-words": { records: [{ word_id: word.word_id }] },
  });
  const api = createLearningApiV1(client);
  await api.getCurriculumWords({ level: 1, limit: 25 });
  await api.getLessonWords({ level: 1, lessonId: "hsk-1-v2-lesson-001" });
  assert.deepEqual(client.calls.map(({ path, options }) => [path, options.query]), [
    ["/api/v1/curriculum/words", { level: 1, limit: 25 }],
    ["/api/v1/slm/lesson-words", { level: 1, lesson_id: "hsk-1-v2-lesson-001" }],
  ]);
  assert.equal("lessons" in client.calls[0].decoded, false);
  assert.equal("lessonIndex" in LEARNING_API_ROUTES, false);
});

test("retention and recovery assignments keep their verified route and level/lesson identity", async () => {
  const client = makeClient({
    "GET /api/v1/slm/retention": { available: [{ lesson_id: "hsk-1-v2-lesson-001", status: "due", attempt_id: "review-1" }] },
    "GET /api/v1/slm/recovery": { status: "available" },
    "POST /api/v1/slm/recovery/assignments": { lesson_id: "recovery-1" },
    "GET /api/v1/slm/recovery/assignments/hsk-1-v2-lesson-001": { lesson: { lesson_id: "hsk-1-v2-lesson-001", status: "assigned", word_ids: [word.word_id] }, records: [{ word_id: word.word_id }] },
  });
  const api = createLearningApiV1(client);
  await api.getRetention({ level: 1 });
  await api.getRecovery({ level: 1 });
  await api.assignRecovery({ level: 1 });
  await api.getRecoveryAssignment({ lessonId: "hsk-1-v2-lesson-001", level: 1 });
  assert.deepEqual(client.calls.map(({ path, options }) => [path, options.method ?? "GET", options.query ?? options.body]), [
    ["/api/v1/slm/retention", "GET", { level: 1 }],
    ["/api/v1/slm/recovery", "GET", { level: 1 }],
    ["/api/v1/slm/recovery/assignments", "POST", { level: 1 }],
    ["/api/v1/slm/recovery/assignments/hsk-1-v2-lesson-001", "GET", { level: 1 }],
  ]);
});

test("writing practice receipts preserve the Worker object map envelope", async () => {
  const receipts = { [word.word_id]: { guided: 2, independent: null } };
  const client = makeClient({ "GET /api/v1/slm/writing-practice": { receipts } });
  const api = createLearningApiV1(client);
  const response = await api.getWritingPractice({ session_id: "session-1" });
  assert.deepEqual(response.value, { receipts });
  assert.deepEqual(client.calls[0].options.query, { session_id: "session-1" });

  const invalidClient = makeClient({ "GET /api/v1/slm/writing-practice": { receipts: [] } });
  const invalid = await createLearningApiV1(invalidClient).getWritingPractice({ session_id: "session-1" });
  assert.equal(invalid.ok, false);
});

test("progress and sessions serialize only Worker-supported learner fields", async () => {
  const client = makeClient({
    "GET /api/v1/slm/progress": { progress: [{ level: 1, word_id: word.word_id, state: "LEARNING", revision: 2 }] },
    "PUT /api/v1/slm/progress": { ok: true, revision: 3, updated_at: "2026-12-01T00:00:00Z" },
    "GET /api/v1/slm/sessions": { sessions: [] },
    "PUT /api/v1/slm/sessions": { ok: true, revision: 1, updated_at: "2026-12-01T00:00:00Z" },
  });
  const api = createLearningApiV1(client);
  await api.getProgress({ level: 1 });
  await api.saveProgress({ level: 1, word_id: word.word_id, state: "LEARNING", expected_revision: 2, user_id: "forged", score: 100 });
  await api.getSession({ client_key: "client-a", user_id: "forged" });
  await api.saveSession({ client_key: "client-a", level: 1, lesson_id: "hsk-1-v2-lesson-001", current_word_id: word.word_id, section: "hanzi_translation", question_position: 0, answers: {}, expected_revision: 0, score: 100 });
  assert.deepEqual(client.calls[1].options.body, { level: 1, word_id: word.word_id, state: "LEARNING", expected_revision: 2 });
  assert.deepEqual(client.calls[3].options.body, { client_key: "client-a", level: 1, lesson_id: "hsk-1-v2-lesson-001", question_position: 0, answers: {}, expected_revision: 0, current_word_id: word.word_id, section: "hanzi_translation" });
  assert.equal("user_id" in client.calls[1].options.body, false);
  assert.equal("score" in client.calls[3].options.body, false);
  assert.deepEqual(client.calls[2].options.query, { client_key: "client-a" });
});

test("writing practice and autosave use distinct verified request DTOs with no client grade", async () => {
  const trace = { cells: [{ strokes: [{ points: [[0, 0], [1000, 1000]] }] }] };
  const autosave = createWritingAttempt({ level: 1, wordId: word.word_id, mode: "independent", idempotencyKey: "write-1", input: trace, sessionId: "session-1" });
  assert.deepEqual(autosave, { level: 1, word_id: word.word_id, mode: "independent", idempotency_key: "write-1", input: trace, session_id: "session-1" });
  assert.equal("score" in autosave, false);
  const practice = createWritingPracticeSubmission({ level: 1, sessionId: "session-1", wordId: word.word_id, mode: "guided", idempotencyKey: "practice-1", cells: trace.cells });
  assert.deepEqual(practice, { level: 1, session_id: "session-1", word_id: word.word_id, mode: "guided", idempotency_key: "practice-1", cells: trace.cells });
  const client = makeClient({
    "POST /api/v1/slm/writing-attempts": { ok: true, id: "attempt-1", created_at: "2026-12-01T00:00:00Z" },
    "POST /api/v1/slm/writing-practice": { id: "receipt-1", grade: "worker-owned", receipt: {} },
  });
  const api = createLearningApiV1(client);
  const saved = await api.submitWritingAttempt(autosave);
  const graded = await api.createWritingPractice(practice);
  assert.deepEqual(saved.value, { ok: true, id: "attempt-1", created_at: "2026-12-01T00:00:00Z" });
  assert.equal(graded.value.grade, "worker-owned");
  assert.equal("grade" in client.calls[0].options.body, false);
  assert.equal(client.calls[0].path, "/api/v1/slm/writing-attempts");
  assert.equal(client.calls[1].path, "/api/v1/slm/writing-practice");
  assert.equal(client.calls[1].options.body.action, "challenge");
  assert.equal(client.calls[2].options.body.challenge_id, "synthetic-challenge");
});

test("assessment and final exam submissions send only attempt IDs and preserve server outcomes", async () => {
  const serverAssessmentResult = { attempt_id: "attempt-1", passed: true, score: 0.91, completed_at: "2026-12-01T00:00:00Z" };
  const serverExamResult = { exam_id: "exam-1", passed: false, score: 0.88 };
  const client = makeClient({
    "POST /api/v1/slm/assessment/submit": serverAssessmentResult,
    "POST /api/v1/slm/final-exams/submit": serverExamResult,
    "PUT /api/v1/slm/assessment": { ok: true, revision: 2, updated_at: "2026-12-01T00:00:00Z" },
    "PUT /api/v1/slm/final-exams/answer": { ok: true, revision: 2 },
    "POST /api/v1/slm/final-exams": { attempt_id: "exam-1", questions: [] },
  });
  const api = createLearningApiV1(client);
  await api.saveAssessment({ attempt_id: "attempt-1", expected_revision: 1, section: "hanzi_translation", word_id: word.word_id, answer: 0, score: 1 });
  await api.startFinalExam({ level: 1, language: "en", idempotency_key: "exam-start-1", score: 1 });
  await api.saveFinalExamAnswer({ attempt_id: "exam-1", expected_revision: 1, section: "pinyin_hanzi", word_id: word.word_id, answer: 0, cursor_section: "pinyin_hanzi", cursor_position: 1, score: 1 });
  const assessment = await api.submitAssessment({ attempt_id: "attempt-1", passed: true, score: 1 });
  const exam = await api.submitFinalExam({ attempt_id: "exam-1", passed: true, score: 1 });
  assert.deepEqual(assessment.value, serverAssessmentResult);
  assert.deepEqual(exam.value, serverExamResult);
  assert.equal(client.calls[0].path, "/api/v1/slm/assessment");
  assert.deepEqual(client.calls[0].options.body, { attempt_id: "attempt-1", expected_revision: 1, section: "hanzi_translation", word_id: word.word_id, answer: 0 });
  assert.deepEqual(client.calls[1].options.body, { level: 1, language: "en", idempotency_key: "exam-start-1" });
  assert.deepEqual(client.calls[2].options.body, { attempt_id: "exam-1", expected_revision: 1, section: "pinyin_hanzi", word_id: word.word_id, answer: 0, cursor_section: "pinyin_hanzi", cursor_position: 1 });
  assert.deepEqual(client.calls[3].options.body, { attempt_id: "attempt-1" });
  assert.deepEqual(client.calls[4].options.body, { attempt_id: "exam-1" });
});

test("public assessment question projections reject leaked answer keys", () => {
  const client = createLearningApiV1(makeClient({ "GET /api/v1/slm/assessment": { attempt_id: "a", questions: [{ word_id: "w", prompt: "p", options: [], answer: "secret" }] } }));
  return client.getAssessment({ attempt_id: "a" }).then((result) => assert.equal(result.ok, false));
});

test("certificate operations use separate Worker endpoints and never issue client-side", async () => {
  const client = makeClient({
    "GET /api/v1/me/certificates": { certificates: [{ verification_id: "v1" }] },
    "GET /api/v1/me/certificates/v1": { certificate: { verification_id: "v1", status: "issued" } },
    "GET /api/v1/me/certification-requirements": { level: 1, certification: { eligible: false } },
    "GET /api/v1/slm/certificates": { certificates: [{ id: "c1" }] },
    "GET /api/v1/slm/certificates/c1": { certificate: { id: "c1", status: "issued" } },
    "POST /api/v1/slm/certificates": { certificate: { id: "issued-by-worker" } },
  });
  const api = createLearningApiV1(client);
  const course = await api.getCourseCertificates();
  await api.getCourseCertificate({ verification_id: "v1" });
  await api.getCertificationRequirements({ level: 1 });
  await api.getSlmCertificates();
  await api.getSlmCertificate({ certificateId: "c1" });
  const issued = await api.issueSlmCertificate({ exam_id: "exam-1", first_name: "Synthetic", last_name: "Learner", confirm: true });
  assert.equal(course.value.certificates[0].verification_id, "v1");
  assert.equal(issued.value.certificate.id, "issued-by-worker");
  assert.deepEqual(client.calls.map(({ path }) => path), [
    "/api/v1/me/certificates", "/api/v1/me/certificates/v1", "/api/v1/me/certification-requirements",
    "/api/v1/slm/certificates", "/api/v1/slm/certificates/c1", "/api/v1/slm/certificates",
  ]);
  assert.throws(() => api.issueSlmCertificate({ exam_id: "exam-1", first_name: "A", last_name: "B", confirm: false }), /confirmation/);
});

test("server results and certificate records are only projected, never recalculated", () => {
  const result = { passed: false, score: 0.59, historical_snapshot_id: "snapshot-v1" };
  assert.equal(presentAssessmentResult(result), result);
  const certificate = { certificate_id: "server-issued", status: "issued" };
  assert.deepEqual(certificatePresentation(certificate), { ...certificate, canIssue: false, canRecalculate: false });
});

test("sanitized radical catalog retains canonical IDs and review status", () => {
  assert.equal(validateRadicalCatalog(), RADICALS);
  assert.equal(RADICALS.length, 214);
  assert.equal(new Set(RADICALS.map((record) => record.id)).size, 214);
  assert.ok(RADICALS.every((record) => record.verification_status === "unverified"));
  assert.ok(RADICALS.every((record) => record.tajik_translation_status === "AI_DRAFT"));
  assert.ok(RADICALS.every((record) => !("source_locator" in record) && !("examples" in record)));
  assert.deepEqual(radicalExampleStatus(RADICALS[0]), { status: "unverified", mayLabelHumanApproved: false, localizationStatus: "synthetic_unreviewed" });
  assert.deepEqual(approvedRadicalExamples(RADICALS[0]), []);
});

function makeClient(responses = {}) {
  const calls = [];
  return {
    calls,
    async request(path, options = {}, decoder) {
      const method = options.method ?? "GET";
      const value = options.body?.action === "challenge" ? { challenge_id: "synthetic-challenge" } : responses[`${method} ${path}`] ?? defaultPayload(path);
      try {
        const call = { path, options, decoded: decoder.decode(value) };
        calls.push(call);
        return { ok: true, value: call.decoded };
      } catch (error) {
        calls.push({ path, options, error });
        return { ok: false, error: { status: 502, message: error.message } };
      }
    },
  };
}

function defaultPayload(path) {
  if (path.endsWith("/lesson-words") || path.endsWith("/curriculum/words")) return { records: [], next_cursor: null };
  if (path.endsWith("/progress")) return { progress: [] };
  if (path.endsWith("/sessions")) return { sessions: [] };
  if (path.endsWith("/retention")) return { available: [] };
  if (path.endsWith("/writing-practice")) return { receipts: {} };
  if (path.endsWith("/certificates")) return { certificates: [] };
  return { ok: true };
}
