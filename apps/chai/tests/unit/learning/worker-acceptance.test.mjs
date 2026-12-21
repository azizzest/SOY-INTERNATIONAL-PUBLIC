import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateStageApproval } from "./staging-approval.mjs";

const liveRequested = process.env.LEARNING_RUN_AUTHENTICATED_STAGE === "1";
const approvalFile = process.env.LEARNING_STAGE_APPROVAL_FILE;
const fixtureFile = process.env.LEARNING_STAGE_FIXTURE_FILE;
const stageOrigin = process.env.LEARNING_STAGE_ORIGIN;
const productionOrigins = new Set([
  "https://soyint.org",
  "https://www.soyint.org",
  "https://api.soyint.org",
  ...(process.env.LEARNING_PRODUCTION_ORIGINS ?? "").split(",").map((value) => value.trim()).filter(Boolean),
]);
function readJson(path, label) {
  assert.ok(path, `${label} is required when authenticated staging is enabled`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`${label} must point to readable JSON`);
  }
}

function validateStageConfig(approval, fixture, origin) {
  validateStageApproval(approval, origin, productionOrigins);

  assert.equal(fixture?.environment, "staging");
  assert.ok(Number.isInteger(fixture.level) && fixture.level >= 1 && fixture.level <= 4);
  for (const key of ["lesson_id", "word_id", "expired_attempt_id", "failed_exam_id", "passed_exam_id"]) {
    assert.ok(typeof fixture[key] === "string" && fixture[key].length > 0, `SOY staging fixture must provide ${key}`);
  }
  assert.ok(Number.isSafeInteger(fixture.expired_attempt_revision) && fixture.expired_attempt_revision > 0, "SOY staging fixture must provide the expired attempt revision");
  assert.ok(fixture.account_a && fixture.account_b && fixture.account_c && fixture.account_d, "four SOY-provisioned synthetic accounts are required");
  for (const [key, account] of [["account_a", fixture.account_a], ["account_b", fixture.account_b], ["account_c", fixture.account_c], ["account_d", fixture.account_d]]) {
    assert.ok(typeof account.email === "string" && account.email.endsWith(".invalid"), `${key} must use a synthetic .invalid email`);
    assert.ok(typeof account.cookie === "string" && account.cookie.startsWith("soyint_session="), `${key} must provide its session cookie`);
    assert.ok(typeof account.csrf === "string" && account.csrf.length > 0, `${key} must provide its CSRF token`);
    assert.equal(account.verified, true, `${key} must be a verified synthetic learner`);
  }
  for (const key of ["account_a", "account_b", "account_d"]) {
    assert.ok(Number.isInteger(fixture[key].hsk_level) && fixture[key].hsk_level >= fixture.level, `${key} must be authorized for the fixture level`);
  }
  assert.equal(fixture.account_a.completed_lesson_id, fixture.lesson_id, "assessment fixture must be a completed canonical lesson for account A");
  assert.equal(fixture.account_a.final_exam_eligible, true, "account A must be eligible for a synthetic final exam");
  assert.equal(fixture.account_a.no_active_or_passed_final_exam, true, "account A must be clear to start a synthetic final exam");
  assert.equal(fixture.account_a.retry_cooldown_clear, true, "account A must have no active final-exam retry cooldown");
  assert.equal(fixture.account_a.expired_attempt_id, fixture.expired_attempt_id, "expired attempt must belong to account A");
  assert.equal(fixture.account_c.failed_exam_id, fixture.failed_exam_id, "failed exam must belong to account C");
  assert.equal(fixture.account_c.passed_exam_id, fixture.passed_exam_id, "passed exam must belong to account C");
  assert.equal(fixture.account_c.certificate_unissued, true, "account C must not already have a certificate for the passed exam level");
  assert.equal(fixture.account_d.recovery_available, true, "account D must have a SOY-provisioned recovery assignment available");
}

let approval;
let fixture;
let base;
if (liveRequested) {
  approval = readJson(approvalFile, "LEARNING_STAGE_APPROVAL_FILE");
  fixture = readJson(fixtureFile, "LEARNING_STAGE_FIXTURE_FILE");
  validateStageConfig(approval, fixture, stageOrigin);
  base = new URL(stageOrigin);
}

test("authenticated service tests are disabled unless explicit staging approval and fixtures are supplied", () => {
  assert.equal(liveRequested, false, "live mode must use a separate invocation with complete approved staging inputs");
  assert.equal(approvalFile ?? "", "");
  assert.equal(fixtureFile ?? "", "");
});

const stageTest = liveRequested ? test : test.skip;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

function noPrivateQuestionFields(value) {
  const privateKey = /^(?:answers?|answer_(?:index|key|value)|accepted_answer|solution|solutions|correct_(?:answer|answers|choice|index|option)|is_correct|expected(?:_answer)?|score(?:_.*)?|scoring|grading(?:_.*)?|passed)$/;
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    for (const [key, child] of Object.entries(node)) {
      const normalizedKey = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/[^a-z0-9]+/g, "_");
      check(!privateKey.test(normalizedKey), `public projection contains private field ${key}`);
      visit(child);
    }
  };
  visit(value);
}

async function request(path, account, { method = "GET", body } = {}) {
  check(path.startsWith("/api/v1/"), "only verified v1 paths are allowed");
  const url = new URL(path, base);
  check(url.origin === base.origin, "request escaped the approved staging origin");
  const response = await fetch(url, {
    method,
    redirect: "manual",
    headers: {
      cookie: account.cookie,
      "x-csrf-token": account.csrf,
      origin: base.origin,
      "sec-fetch-site": "same-origin",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await response.text();
  let payload = null;
  if (raw) {
    try { payload = JSON.parse(raw); } catch { throw new Error("service returned a non-JSON response"); }
  }
  check(response.status < 300 || response.status >= 400, "redirects are forbidden during acceptance tests");
  return { status: response.status, payload };
}

function idempotencyKey() {
  return `chai-accept-${globalThis.crypto.randomUUID()}`;
}

async function startAssessment() {
  return request("/api/v1/slm/assessments", fixture.account_a, {
    method: "POST",
    body: { level: fixture.level, lesson_id: fixture.lesson_id, kind: "initial", language: "en", idempotency_key: idempotencyKey() },
  });
}

stageTest("assessment and final-exam projections omit private scoring material and enforce ownership", async () => {
  const assessment = await startAssessment();
  check(assessment.status === 201, "assessment start must succeed for the SOY-provisioned eligible fixture");
  noPrivateQuestionFields(assessment.payload.questions);
  const assessmentRead = await request(`/api/v1/slm/assessment?attempt_id=${encodeURIComponent(assessment.payload.attempt_id)}`, fixture.account_b);
  check(assessmentRead.status === 404, "another learner must not read the assessment");

  const exam = await request("/api/v1/slm/final-exams", fixture.account_a, {
    method: "POST", body: { level: fixture.level, language: "en", idempotency_key: idempotencyKey() },
  });
  check(exam.status === 201, "fresh eligible final exam must start");
  noPrivateQuestionFields(exam.payload.questions);
  const examRead = await request(`/api/v1/slm/final-exams?attempt_id=${encodeURIComponent(exam.payload.attempt_id)}`, fixture.account_b);
  check(examRead.status === 404, "another learner must not read the final exam");
  const firstQuestion = exam.payload.questions?.hanzi_translation?.[0];
  check(firstQuestion && typeof firstQuestion.word_id === "string", "final exam must provide a public recognition question");
  const answerBody = {
    attempt_id: exam.payload.attempt_id, expected_revision: exam.payload.revision,
    section: "hanzi_translation", word_id: firstQuestion.word_id, answer: 0, score: 987654321,
  };
  const saved = await request("/api/v1/slm/final-exams/answer", fixture.account_a, { method: "PUT", body: answerBody });
  check(saved.status === 200, "final exam answer must save");
  const answerReplay = await request("/api/v1/slm/final-exams/answer", fixture.account_a, { method: "PUT", body: answerBody });
  check(answerReplay.status === 409, "replayed final exam answer with stale revision must conflict");
  const submitted = await request("/api/v1/slm/final-exams/submit", fixture.account_a, {
    method: "POST", body: { attempt_id: exam.payload.attempt_id, score: 987654321, passed: true },
  });
  check(submitted.status === 200 && submitted.payload.result?.score && typeof submitted.payload.result.passed === "boolean", "Worker must return final exam outcome");
  check(!JSON.stringify(submitted.payload.result).includes("987654321"), "client score sentinel must not appear in final exam outcome");
  const repeated = await request("/api/v1/slm/final-exams/submit", fixture.account_a, { method: "POST", body: { attempt_id: exam.payload.attempt_id } });
  check(repeated.status === 200 && repeated.payload.result?.completed_at === submitted.payload.result.completed_at, "final exam replay must return the persisted outcome");
  check(JSON.stringify(repeated.payload.result.score) === JSON.stringify(submitted.payload.result.score)
    && repeated.payload.result.passed === submitted.payload.result.passed,
  "final exam replay must preserve the Worker score and pass status");
});

stageTest("progress persists with one winner under concurrent revision writes; sessions remain owner scoped", async () => {
  const progressPath = `/api/v1/slm/progress?level=${fixture.level}`;
  const before = await request(progressPath, fixture.account_a);
  check(before.status === 200, "progress must be readable");
  const words = await request(`/api/v1/slm/lesson-words?level=${fixture.level}&lesson_id=${encodeURIComponent(fixture.lesson_id)}`, fixture.account_a);
  check(words.status === 200 && Array.isArray(words.payload.records) && words.payload.records.length > 0, "fixture lesson must return published words");
  const rowFor = (wordId) => before.payload.progress.find((item) => item.level === fixture.level && item.word_id === wordId);
  const writableWord = words.payload.records.find((item) => {
    const current = rowFor(item.word_id);
    return !current || ["NOT_STARTED", "LEARNING"].includes(current.state);
  });
  check(writableWord && typeof writableWord.word_id === "string", "fixture lesson must contain a canonical word without mastered progress");
  const row = rowFor(writableWord.word_id);
  const revision = row?.revision ?? 0;
  const save = () => request("/api/v1/slm/progress", fixture.account_a, { method: "PUT", body: {
    level: fixture.level, word_id: writableWord.word_id, state: "LEARNING", expected_revision: revision,
  } });
  const concurrent = await Promise.all([save(), save()]);
  check(concurrent.filter((item) => item.status === 200).length === 1, "one concurrent progress write must win");
  check(concurrent.filter((item) => item.status === 409).length === 1, "stale concurrent progress write must conflict");
  const after = await request(progressPath, fixture.account_a);
  check(after.status === 200 && after.payload.progress.some((item) => item.word_id === writableWord.word_id && item.state === "LEARNING"), "progress write must persist");

  const firstWordId = words.payload.records[0].word_id;
  check(typeof firstWordId === "string" && firstWordId.length > 0, "SOY lesson response must provide its canonical first word ID");
  const clientKey = `chai-${globalThis.crypto.randomUUID().replaceAll("-", "")}`;
  const savedSession = await request("/api/v1/slm/sessions", fixture.account_a, { method: "PUT", body: {
    client_key: clientKey, level: fixture.level, lesson_id: fixture.lesson_id, current_word_id: firstWordId,
    section: "hanzi_translation", question_position: 0, answers: [], expected_revision: 0,
  } });
  check(savedSession.status === 200 || savedSession.status === 201, "synthetic session must save");
  const ownerSession = await request(`/api/v1/slm/sessions?client_key=${encodeURIComponent(clientKey)}`, fixture.account_a);
  check(ownerSession.status === 200 && ownerSession.payload.sessions.length === 1, "owner must read the saved session");
  const otherSession = await request(`/api/v1/slm/sessions?client_key=${encodeURIComponent(clientKey)}`, fixture.account_b);
  check(otherSession.status === 200 && otherSession.payload.sessions.length === 0, "another learner must not read the session");
});

stageTest("assessment answer replay conflicts; client-supplied score and pass fields do not affect Worker scoring", async () => {
  const started = await startAssessment();
  check(started.status === 201, "assessment start must succeed");
  const section = started.payload.section;
  const question = started.payload.questions?.[section]?.[0] ?? started.payload.questions?.[0];
  check(question && typeof question.word_id === "string", "assessment must provide a public question");
  const answer = {
    attempt_id: started.payload.attempt_id, expected_revision: started.payload.revision, section,
    word_id: question.word_id, answer: 0, score: 987654321,
  };
  const saved = await request("/api/v1/slm/assessment", fixture.account_a, { method: "PUT", body: answer });
  check(saved.status === 200, "assessment answer must save");
  const replay = await request("/api/v1/slm/assessment", fixture.account_a, { method: "PUT", body: answer });
  check(replay.status === 409, "replayed answer with stale revision must conflict");
  const submitted = await request("/api/v1/slm/assessment/submit", fixture.account_a, {
    method: "POST", body: { attempt_id: started.payload.attempt_id, score: 987654321, passed: true },
  });
  check(submitted.status === 200 && submitted.payload.score && typeof submitted.payload.passed === "boolean", "Worker must return its scored result");
  check(!JSON.stringify(submitted.payload).includes("987654321"), "client score sentinel must not appear in Worker result");
  const repeated = await request("/api/v1/slm/assessment/submit", fixture.account_a, { method: "POST", body: { attempt_id: started.payload.attempt_id } });
  check(repeated.status === 200 && repeated.payload.duplicate === true, "assessment submit replay must return saved result");
  check(JSON.stringify(repeated.payload.score) === JSON.stringify(submitted.payload.score), "replayed score must match the persisted Worker score");
  check(repeated.payload.passed === submitted.payload.passed && repeated.payload.completed_at === submitted.payload.completed_at, "replayed outcome must remain stable");

  const emptyAttempt = async (tamper) => {
    const attempt = await startAssessment();
    check(attempt.status === 201, "control assessment start must succeed");
    const body = { attempt_id: attempt.payload.attempt_id };
    if (tamper) Object.assign(body, { score: 987654321, passed: true });
    const result = await request("/api/v1/slm/assessment/submit", fixture.account_a, { method: "POST", body });
    check(result.status === 200 && result.payload.score && typeof result.payload.passed === "boolean", "empty assessment must be scored by Worker");
    return result.payload;
  };
  const tamperedEmpty = await emptyAttempt(true);
  const cleanEmpty = await emptyAttempt(false);
  check(stableStringify(tamperedEmpty.score) === stableStringify(cleanEmpty.score), "client score must not change a no-answer server score");
  check(tamperedEmpty.passed === cleanEmpty.passed, "client pass status must not change the server outcome");
});

stageTest("expired delayed assessment rejects answer writes and submission", async () => {
  const path = `/api/v1/slm/assessment?attempt_id=${encodeURIComponent(fixture.expired_attempt_id)}`;
  const expired = await request(path, fixture.account_a);
  check(expired.status === 403 || (expired.status === 200 && expired.payload.status === "expired"), "SOY-provisioned expired attempt must remain ineligible to the owner outside its claimed schedule");
  const write = await request("/api/v1/slm/assessment", fixture.account_a, { method: "PUT", body: {
    attempt_id: fixture.expired_attempt_id, expected_revision: fixture.expired_attempt_revision,
    section: "hanzi_translation", word_id: fixture.word_id, answer: 0,
  } });
  check(write.status === 404, "expired attempt must reject answer writes");
  const submit = await request("/api/v1/slm/assessment/submit", fixture.account_a, { method: "POST", body: { attempt_id: fixture.expired_attempt_id } });
  check(submit.status === 409, "expired attempt must reject submission");
});

stageTest("recovery assignment content is generated by SOY and remains owner scoped", async () => {
  const state = await request(`/api/v1/slm/recovery?level=${fixture.level}`, fixture.account_d);
  check(state.status === 200, "recovery state must be readable for the provisioned learner");
  check(state.payload.can_generate === true && state.payload.eligible_count >= 10, "SOY must report at least ten recovery-eligible words and allow generation");
  const assignment = await request("/api/v1/slm/recovery/assignments", fixture.account_d, {
    method: "POST", body: { level: fixture.level },
  });
  check([200, 201].includes(assignment.status) && typeof assignment.payload.lesson_id === "string", "SOY must return the canonical recovery assignment ID");
  const path = `/api/v1/slm/recovery/assignments/${encodeURIComponent(assignment.payload.lesson_id)}?level=${fixture.level}`;
  const owner = await request(path, fixture.account_d);
  check(owner.status === 200 && owner.payload.lesson?.lesson_id === assignment.payload.lesson_id, "owner must read the SOY-created recovery assignment");
  check(Array.isArray(owner.payload.records) && owner.payload.records.length > 0
    && owner.payload.records.every((record) => typeof record.word_id === "string"),
  "recovery assignment must preserve its returned canonical word IDs");
  const other = await request(path, fixture.account_b);
  check(other.status === 404, "another learner must not read recovery assignment content");
});

stageTest("certificate issue requires a server-passed exam and is concurrent, owner scoped, and replay stable", async () => {
  const body = (examId) => ({ exam_id: examId, first_name: "Synthetic", last_name: "Learner", confirm: true });
  const denied = await request("/api/v1/slm/certificates", fixture.account_c, { method: "POST", body: body(fixture.failed_exam_id) });
  check(denied.status === 403, "certificate issue must reject a failed exam");
  const issue = () => request("/api/v1/slm/certificates", fixture.account_c, { method: "POST", body: body(fixture.passed_exam_id) });
  const issued = await Promise.all([issue(), issue()]);
  check(issued.filter((item) => item.status === 201).length === 1, "one concurrent certificate issue must create the certificate");
  check(issued.filter((item) => item.status === 200).length === 1, "concurrent duplicate issue must return the existing certificate");
  const certificateId = issued[0].payload.certificate?.id;
  check(typeof certificateId === "string" && certificateId.length > 0 && issued[1].payload.certificate?.id === certificateId, "concurrent issue must return the same certificate ID");
  const owner = await request(`/api/v1/slm/certificates/${encodeURIComponent(certificateId)}`, fixture.account_c);
  const other = await request(`/api/v1/slm/certificates/${encodeURIComponent(certificateId)}`, fixture.account_b);
  check(owner.status === 200 && owner.payload.certificate?.id === certificateId, "owner must read the issued certificate");
  check(owner.payload.certificate?.exam_id === fixture.passed_exam_id && owner.payload.certificate?.level === fixture.level, "certificate must retain its server-passed exam and level references");
  check(other.status === 404, "another learner must not read the certificate");
  const replay = await issue();
  check(replay.status === 200 && replay.payload.certificate?.id === certificateId, "certificate issue replay must return the immutable existing ID");
  check(replay.payload.certificate?.certificate_number === owner.payload.certificate?.certificate_number
    && replay.payload.certificate?.recipient_name === owner.payload.certificate?.recipient_name
    && replay.payload.certificate?.issued_at === owner.payload.certificate?.issued_at
    && replay.payload.certificate?.exam_id === owner.payload.certificate?.exam_id
    && replay.payload.certificate?.result_json === owner.payload.certificate?.result_json,
  "certificate replay must preserve the issued record");
});
