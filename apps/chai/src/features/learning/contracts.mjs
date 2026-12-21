import { publicCurriculumPage, publicCurriculumLesson } from "./public-curriculum-page.mjs";
import { lessonsForLevel } from "./curriculum.mjs";
/** Verified SOY Worker route paths used by the learning feature. */
export const LEARNING_API_ROUTES = Object.freeze({
  curriculumWords: "/api/v1/curriculum/words",
  lessonWords: "/api/v1/slm/lesson-words",
  progress: "/api/v1/slm/progress",
  sessions: "/api/v1/slm/sessions",
  retention: "/api/v1/slm/retention",
  recovery: "/api/v1/slm/recovery",
  recoveryAssignments: "/api/v1/slm/recovery/assignments",
  writingPractice: "/api/v1/slm/writing-practice",
  writingAttempts: "/api/v1/slm/writing-attempts",
  assessments: "/api/v1/slm/assessments",
  assessment: "/api/v1/slm/assessment",
  assessmentSubmit: "/api/v1/slm/assessment/submit",
  finalExams: "/api/v1/slm/final-exams",
  finalExamAnswer: "/api/v1/slm/final-exams/answer",
  finalExamSubmit: "/api/v1/slm/final-exams/submit",
  courseCertificates: "/api/v1/me/certificates",
  certificationRequirements: "/api/v1/me/certification-requirements",
  slmCertificates: "/api/v1/slm/certificates",
});

const API_METHODS = Object.freeze([
  "getCurriculumWords", "getLessonWords", "getProgress", "saveProgress",
  "getSession", "saveSession", "getRetention", "getRecovery",
  "assignRecovery", "getRecoveryAssignment", "getWritingPractice",
  "createWritingPractice", "submitWritingAttempt", "startAssessment",
  "getAssessment", "saveAssessment", "submitAssessment", "startFinalExam",
  "getFinalExam", "saveFinalExamAnswer", "submitFinalExam",
  "getCourseCertificates", "getCourseCertificate",
  "getCertificationRequirements", "getSlmCertificates", "getSlmCertificate",
  "issueSlmCertificate",
]);

export function assertLearningApi(api) {
  const missing = API_METHODS.filter((method) => typeof api?.[method] !== "function");
  if (missing.length) throw new TypeError(`Learning API adapter is missing: ${missing.join(", ")}`);
  return api;
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function containsAnswerKey(value) {
  if (Array.isArray(value)) return value.some(containsAnswerKey);
  if (!isRecord(value)) return false;
  for (const [key, child] of Object.entries(value)) {
    if (["answer", "answer_key", "correct_answer", "expected_answer", "score", "passed"].includes(key.toLowerCase())) return true;
    if (containsAnswerKey(child)) return true;
  }
  return false;
}

function objectDecoder(requiredKeys = []) {
  return {
    decode(value) {
      if (!isRecord(value)) throw new TypeError("Expected an object response from SOY.");
      for (const key of requiredKeys) if (!(key in value)) throw new TypeError(`SOY response is missing ${key}.`);
      // Public assessment projections must never carry an answer key in question DTOs.
      if ("questions" in value && containsAnswerKey(value.questions)) {
        throw new TypeError("SOY assessment question projection contains a private answer field.");
      }
      return value;
    },
  };
}

function arrayEnvelope(key) {
  return {
    decode(value) {
      const data = objectDecoder([key]).decode(value);
      if (!Array.isArray(data[key])) throw new TypeError(`SOY response ${key} must be an array.`);
      return data;
    },
  };
}

function objectMapEnvelope(key) {
  return {
    decode(value) {
      const data = objectDecoder([key]).decode(value);
      if (!isRecord(data[key])) throw new TypeError(`SOY response ${key} must be an object map.`);
      return data;
    },
  };
}

function requiredString(input, key) {
  if (typeof input?.[key] !== "string" || input[key].length === 0) throw new TypeError(`${key} is required.`);
  return input[key];
}

function requiredInteger(input, key) {
  if (!Number.isSafeInteger(input?.[key]) || input[key] < 1) throw new TypeError(`${key} must be a positive integer.`);
  if (key === "level" && input[key] > 4) throw new RangeError("Only HSK levels 1–4 are supported.");
  return input[key];
}

function pickQuery(input, keys) {
  return Object.fromEntries(keys.filter((key) => input?.[key] !== undefined).map((key) => [key, input[key]]));
}

function request(api, path, options, decoder = objectDecoder()) {
  if (typeof api?.request !== "function") throw new TypeError("CORE ApiClient.request is required.");
  return api.request(path, options, decoder);
}

/**
 * Adapter for the verified SOY v1 Worker routes. Results retain CORE's Result
 * envelope. No method creates curriculum indexes or computes learner outcomes.
 */
export function createLearningApiV1(api) {
  return Object.freeze({
    async getCurriculumWords(query = {}, signal) {
      if (import.meta.env?.VITE_PUBLIC_CURRICULUM_SNAPSHOT === "true") {
        const level = Number(query.level), cursor = Number(query.cursor ?? 0), limit = Math.min(100, Number(query.limit ?? 100));
        if ([1,2,3,4].includes(level) && Number.isInteger(cursor) && cursor >= 0 && cursor <= 5000 && Number.isInteger(limit) && limit >= 1) {
          try {
            const response = await fetch(`/curriculum/v1/hsk-${level}.json`, {signal});
            if (response.ok) {
              const data = await response.json();
              const page = publicCurriculumPage(data, level, cursor, limit);
              if (page) return {ok:true, value:page};
            }
          } catch (error) { if (signal?.aborted) throw error; }
        }
      }
      return request(api, LEARNING_API_ROUTES.curriculumWords, { query: pickQuery(query, ["level", "cursor", "limit"]), signal }, arrayEnvelope("records"));
    },
    async getLessonWords(input = {}, signal = input.signal) {
      const level = input.level;
      const lessonId = input.lesson_id ?? input.lessonId;
      requiredInteger({ level }, "level"); requiredString({ lessonId }, "lessonId");
      if (import.meta.env?.VITE_PUBLIC_CURRICULUM_SNAPSHOT === "true") {
        const lesson = lessonsForLevel(level).find(row => row.lesson_id === lessonId);
        if (lesson) {
          try {
            const response = await fetch(`/curriculum/v1/hsk-${level}.json`, { signal });
            if (response.ok) {
              const page = publicCurriculumLesson(await response.json(), level, lesson);
              if (page) return { ok: true, value: page };
            }
          } catch (error) { if (signal?.aborted) throw error; }
        }
      }
      return request(api, LEARNING_API_ROUTES.lessonWords, { query: { level, lesson_id: lessonId }, signal }, arrayEnvelope("records"));
    },
    getProgressSummary({ level, signal: embeddedSignal } = {}, signal = embeddedSignal) {
      requiredInteger({ level }, "level");
      return request(api, LEARNING_API_ROUTES.progress + "/summary", { query: { level }, signal }, objectDecoder(["count"]));
    },
    getProgress({ level, signal: embeddedSignal } = {}, signal = embeddedSignal) {
      return request(api, LEARNING_API_ROUTES.progress, { query: { level }, signal }, arrayEnvelope("progress"));
    },
    getProgressPage({ level, cursor, signal: embeddedSignal } = {}, signal = embeddedSignal) {
      requiredInteger({ level }, "level");
      return request(api, LEARNING_API_ROUTES.progress + "/page", { query: pickQuery({ level, cursor }, ["level", "cursor"]), signal }, objectDecoder(["progress", "next_cursor"]));
    },
    saveProgress(input, signal) {
      requiredInteger(input, "level"); requiredString(input, "word_id"); requiredString(input, "state");
      if (!Number.isSafeInteger(input.expected_revision) || input.expected_revision < 0) throw new TypeError("expected_revision must be a nonnegative integer.");
      return request(api, LEARNING_API_ROUTES.progress, { method: "PUT", body: { level: input.level, word_id: input.word_id, state: input.state, expected_revision: input.expected_revision }, signal });
    },
    getSession(query = {}, signal = query.signal) {
      return request(api, LEARNING_API_ROUTES.sessions, { query: pickQuery(query, ["client_key"]), signal }, arrayEnvelope("sessions"));
    },
    saveSession(input, signal) {
      const body = {
        client_key: requiredString(input, "client_key"),
        level: requiredInteger(input, "level"),
        lesson_id: requiredString(input, "lesson_id"),
        question_position: input.question_position,
        answers: input.answers,
        expected_revision: input.expected_revision,
      };
      for (const key of ["current_word_id", "section"]) if (input[key] !== undefined) body[key] = input[key];
      return request(api, LEARNING_API_ROUTES.sessions, { method: "PUT", body, signal });
    },
    getRetention({ level, signal: embeddedSignal } = {}, signal = embeddedSignal) {
      return request(api, LEARNING_API_ROUTES.retention, { query: { level }, signal }, arrayEnvelope("available"));
    },
    getRecovery({ level, signal: embeddedSignal } = {}, signal = embeddedSignal) {
      return request(api, LEARNING_API_ROUTES.recovery, { query: pickQuery({ level }, ["level"]), signal });
    },
    assignRecovery({ level, signal } = {}) {
      requiredInteger({ level }, "level");
      return request(api, LEARNING_API_ROUTES.recoveryAssignments, { method: "POST", body: { level }, signal });
    },
    getRecoveryAssignment(input = {}, signal = input.signal) {
      const lessonId = input.lesson_id ?? input.lessonId;
      const { level } = input;
      requiredString({ lessonId }, "lessonId"); requiredInteger({ level }, "level");
      return request(api, `${LEARNING_API_ROUTES.recoveryAssignments}/${encodeURIComponent(lessonId)}`, { query: { level }, signal }, objectDecoder(["lesson", "records"]));
    },
    getWritingPractice({ session_id, word_id, signal: embeddedSignal } = {}, signal = embeddedSignal) {
      return request(api, LEARNING_API_ROUTES.writingPractice, { query: pickQuery({ session_id, word_id }, ["session_id", "word_id"]), signal }, objectMapEnvelope("receipts"));
    },
    async createWritingPractice(input, signal) {
      const body = {
        level: requiredInteger(input, "level"),
        session_id: requiredString(input, "session_id"),
        word_id: requiredString(input, "word_id"),
        mode: input.mode,
        idempotency_key: requiredString(input, "idempotency_key"),
      };
      if (body.mode !== "guided" && body.mode !== "independent") throw new TypeError("mode must be guided or independent.");
      if (input.cells !== undefined) body.cells = input.cells;
      if (input.skip !== undefined) body.skip = input.skip;
      if(body.mode === "guided") {
        const challenge=await request(api, LEARNING_API_ROUTES.writingPractice, { method: "POST", body: {...body, action:"challenge"}, signal }, objectDecoder(["challenge_id"]));
        if(!challenge.ok)return challenge;
        body.challenge_id=challenge.value.challenge_id;
      }
      return request(api, LEARNING_API_ROUTES.writingPractice, { method: "POST", body, signal });
    },
    submitWritingAttempt(input, signal) {
      const body = {
        level: requiredInteger(input, "level"),
        word_id: requiredString(input, "word_id"),
        mode: input.mode,
        idempotency_key: requiredString(input, "idempotency_key"),
        input: input.input,
      };
      if (body.mode !== "guided" && body.mode !== "independent") throw new TypeError("mode must be guided or independent.");
      if (input.session_id !== undefined) body.session_id = input.session_id;
      return request(api, LEARNING_API_ROUTES.writingAttempts, { method: "POST", body, signal });
    },
    startAssessment(input, signal) {
      const body = {
        level: requiredInteger(input, "level"),
        lesson_id: requiredString(input, "lesson_id"),
        kind: input.kind,
        idempotency_key: requiredString(input, "idempotency_key"),
      };
      if (body.kind !== "initial" && body.kind !== "delayed") throw new TypeError("kind must be initial or delayed.");
      if (input.language !== undefined) body.language = input.language;
      return request(api, LEARNING_API_ROUTES.assessments, { method: "POST", body, signal }, objectDecoder());
    },
    getAssessment({ attempt_id, signal: embeddedSignal } = {}, signal = embeddedSignal) {
      return request(api, LEARNING_API_ROUTES.assessment, { query: pickQuery({ attempt_id }, ["attempt_id"]), signal }, objectDecoder());
    },
    saveAssessment(input, signal) {
      const body = {
        attempt_id: requiredString(input, "attempt_id"),
        expected_revision: input.expected_revision,
        section: requiredString(input, "section"),
        word_id: requiredString(input, "word_id"),
        answer: input.answer,
      };
      if (!("answer" in input)) throw new TypeError("answer is required.");
      if (!Number.isSafeInteger(body.expected_revision) || body.expected_revision < 0) throw new TypeError("expected_revision must be a nonnegative integer.");
      if (input.question_position !== undefined) body.question_position = input.question_position;
      return request(api, LEARNING_API_ROUTES.assessment, { method: "PUT", body, signal });
    },
    submitAssessment({ attempt_id, signal } = {}) {
      requiredString({ attempt_id }, "attempt_id");
      return request(api, LEARNING_API_ROUTES.assessmentSubmit, { method: "POST", body: { attempt_id }, signal });
    },
    startFinalExam(input, signal) {
      const body = {
        level: requiredInteger(input, "level"),
        language: requiredString(input, "language"),
        idempotency_key: requiredString(input, "idempotency_key"),
      };
      return request(api, LEARNING_API_ROUTES.finalExams, { method: "POST", body, signal });
    },
    getFinalExam({ attempt_id, signal: embeddedSignal } = {}, signal = embeddedSignal) {
      return request(api, LEARNING_API_ROUTES.finalExams, { query: pickQuery({ attempt_id }, ["attempt_id"]), signal });
    },
    saveFinalExamAnswer(input, signal) {
      const body = {
        attempt_id: requiredString(input, "attempt_id"),
        expected_revision: input.expected_revision,
        section: requiredString(input, "section"),
        word_id: requiredString(input, "word_id"),
        answer: input.answer,
      };
      if (!("answer" in input)) throw new TypeError("answer is required.");
      if (!Number.isSafeInteger(body.expected_revision) || body.expected_revision < 0) throw new TypeError("expected_revision must be a nonnegative integer.");
      for (const key of ["cursor_section", "cursor_position"]) if (input[key] !== undefined) body[key] = input[key];
      return request(api, LEARNING_API_ROUTES.finalExamAnswer, { method: "PUT", body, signal });
    },
    submitFinalExam({ attempt_id, signal } = {}) {
      requiredString({ attempt_id }, "attempt_id");
      return request(api, LEARNING_API_ROUTES.finalExamSubmit, { method: "POST", body: { attempt_id }, signal });
    },
    getCourseCertificates(signal) {
      return request(api, LEARNING_API_ROUTES.courseCertificates, { signal }, arrayEnvelope("certificates"));
    },
    getCourseCertificate({ verification_id, signal } = {}) {
      requiredString({ verification_id }, "verification_id");
      return request(api, `${LEARNING_API_ROUTES.courseCertificates}/${encodeURIComponent(verification_id)}`, { signal }, objectDecoder(["certificate"]));
    },
    getCertificationRequirements({ level, signal: embeddedSignal } = {}, signal = embeddedSignal) {
      return request(api, LEARNING_API_ROUTES.certificationRequirements, { query: { level }, signal });
    },
    getSlmCertificates(signal) {
      return request(api, LEARNING_API_ROUTES.slmCertificates, { signal }, arrayEnvelope("certificates"));
    },
    getSlmCertificate({ certificateId, signal } = {}) {
      requiredString({ certificateId }, "certificateId");
      return request(api, `${LEARNING_API_ROUTES.slmCertificates}/${encodeURIComponent(certificateId)}`, { signal }, objectDecoder(["certificate"]));
    },
    issueSlmCertificate(input, signal) {
      const body = {
        exam_id: requiredString(input, "exam_id"),
        first_name: requiredString(input, "first_name"),
        last_name: requiredString(input, "last_name"),
        confirm: input.confirm,
      };
      if (body.confirm !== true) throw new TypeError("Certificate issuance requires explicit confirmation.");
      return request(api, LEARNING_API_ROUTES.slmCertificates, { method: "POST", body, signal });
    },
  });
}
