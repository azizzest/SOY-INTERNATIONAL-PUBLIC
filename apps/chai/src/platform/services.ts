import { createApiClient } from "../api-client/api-client";
import { SessionController } from "./session";
import { guardLearningPort } from "./learning-boundary";
import { createUniversityApiV1 } from "../features/universities/api";
import { createWritingReferenceLoader } from "./writing-reference";
import { createAudioPort } from "./audio";
import type { ApiClient, JsonValue, LearningPort, Result } from "../../contracts/core";

const demoUser: { id: string; email: string; display_name: string; language: "en" | "ru" | "tg"; hsk_level: "1" | "2" | "3" | "4"; verified: boolean } = { id: "synthetic-user-1", email: "learner@example.test", display_name: "Demo Learner", language: "en", hsk_level: "1", verified: true };

const learningApiFactories = import.meta.glob("../features/learning/api.mjs", { eager: true, import: "createLearningApiV1" });
const createLearningApiV1 = Object.values(learningApiFactories)[0] as ((api: ApiClient) => LearningPort) | undefined;

function syntheticFetch(): typeof fetch {
  return async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const body = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    const method = init.method ?? "GET";
    let status = 200;
    let value: unknown = { ok: true };
    if (url.pathname === "/api/v1/me" && method === "GET") value = { user: demoUser, onboarding: { status: "complete", required: false }, csrf_token: "synthetic-csrf-token", renewal_due: false };
    else if (url.pathname === "/api/v1/auth/login") value = { ok: true, verified: true, onboarding_required: false, csrf_token: "synthetic-csrf-token", user_id: demoUser.id };
    else if (url.pathname === "/api/v1/auth/renew") value = { renewed: true };
    else if (url.pathname === "/api/v1/auth/logout") value = { ok: true };
    else if (url.pathname === "/api/v1/me" && method === "PUT") value = { ok: true };
    else if (url.pathname === "/api/v1/me/streak") value = { current: 4, longest: 6, timezone: "Asia/Shanghai", last_day: "2026-12-05" };
    else if (url.pathname === "/api/v1/curriculum/words") value = { records: [], next_cursor: null };
    else if (url.pathname === "/api/v1/slm/lesson-words") value = { records: [] };
    else if (url.pathname === "/api/v1/universities") value = { records: [], total: 0, facets: { provinces: [], cities: [], majors: [], languages: [], intakes: [] }, cursor: 0, limit: 20, next_cursor: null };
    else if (url.pathname === "/api/v1/university-favorites") value = { favorites: [] };
    else if (url.pathname === "/api/v1/university-applications") value = { applications: [] };
    else if (url.pathname.startsWith("/api/v1/")) { status = 501; value = { error: "SYNTHETIC_ROUTE_UNAVAILABLE" }; }
    if (url.pathname === "/api/v1/me" && method === "PUT" && (body.language === "en" || body.language === "ru" || body.language === "tg")) demoUser.language = body.language;
    return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
  };
}

function createSyntheticLearningService(): LearningPort {
  const unavailable = (): Result<JsonValue> => ({
    ok: false,
    error: { kind: "unavailable", message: "Synthetic preview does not create or read learner-specific records." },
  });
  return {
    async getCurriculumWords() { return { ok: true, value: { records: [], next_cursor: null } }; },
    async getLessonWords() { return { ok: true, value: { records: [] } }; },
    async getProgress() { return { ok: true, value: { progress: [] } }; },
    async saveProgress() { return unavailable(); },
    async getSession() { return { ok: true, value: { sessions: [] } }; },
    async saveSession() { return unavailable(); },
    async getRetention() { return { ok: true, value: { available: [] } }; },
    async getRecovery() { return unavailable(); },
    async assignRecovery() { return unavailable(); },
    async getRecoveryAssignment() { return unavailable(); },
    async getWritingPractice() { return { ok: true, value: { receipts: [] } }; },
    async createWritingPractice() { return unavailable(); },
    async submitWritingAttempt() { return unavailable(); },
    async startAssessment() { return unavailable(); },
    async getAssessment() { return unavailable(); },
    async saveAssessment() { return unavailable(); },
    async submitAssessment() { return unavailable(); },
    async startFinalExam() { return unavailable(); },
    async getFinalExam() { return unavailable(); },
    async saveFinalExamAnswer() { return unavailable(); },
    async submitFinalExam() { return unavailable(); },
    async getCourseCertificates() { return { ok: true, value: { certificates: [] } }; },
    async getCourseCertificate() { return unavailable(); },
    async getCertificationRequirements() { return unavailable(); },
    async getSlmCertificates() { return { ok: true, value: { certificates: [] } }; },
    async getSlmCertificate() { return unavailable(); },
    async issueSlmCertificate() { return unavailable(); },
  } satisfies LearningPort;
}

export function createCoreServices() {
  let session: SessionController | undefined;
  const synthetic = import.meta.env.DEV;
  const productionApiApproved = import.meta.env.VITE_CHAI_API_ENABLED === "true";
  const approvedFetcher = globalThis.fetch.bind(globalThis);
  const blockedFetcher: typeof fetch = async () => new Response(JSON.stringify({ error: "CHAI_API_NOT_ENABLED" }), { status: 503, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  const fetcher = synthetic ? syntheticFetch() : productionApiApproved ? approvedFetcher : blockedFetcher;
  const writingReferenceLoader = synthetic
    ? async () => { throw new Error("Writing references are unavailable in the synthetic preview."); }
    : createWritingReferenceLoader(fetcher, typeof window === "undefined" ? "http://localhost" : window.location.origin);
  const api = createApiClient({ csrfTokens: { getSessionBoundToken: async (signal) => session?.getSessionBoundToken(signal) ?? null }, fetcher });
  session = new SessionController(api);
  const audioEnabled = !synthetic && productionApiApproved && import.meta.env.VITE_CHAI_AUDIO_ENABLED === "true";
  const audio = createAudioPort(api, session, audioEnabled);
  const rawLearning = synthetic ? createSyntheticLearningService() : productionApiApproved && createLearningApiV1 ? createLearningApiV1(api) : null;
  const learning = rawLearning ? guardLearningPort(rawLearning) : null;
  return { api, session, universityApi: createUniversityApiV1(api), learning, audio, writingReferenceLoader, synthetic } as const;
}

export type CoreServices = ReturnType<typeof createCoreServices>;
