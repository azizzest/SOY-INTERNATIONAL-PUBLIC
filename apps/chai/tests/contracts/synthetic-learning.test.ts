import { describe, expect, it } from "vitest";
import { createCoreServices } from "../../src/platform/services";

describe("synthetic LearningPort contract", () => {
  it("provides empty public collections without inventing learner records", async () => {
    const service = createCoreServices().learning;
    expect(service).not.toBeNull();
    const curriculum = await service!.getCurriculumWords({ level: 1, limit: 20 });
    const lessonWords = await service!.getLessonWords({ level: 1, lessonId: "source-catalog-only" });
    const progress = await service!.getProgress({ level: 1 });
    const sessions = await service!.getSession();
    const retention = await service!.getRetention({ level: 1 });
    const writing = await service!.getWritingPractice({ session_id: "synthetic-preview" });
    const courseCertificates = await service!.getCourseCertificates();
    const slmCertificates = await service!.getSlmCertificates();

    expect(curriculum).toEqual({ ok: true, value: { records: [], next_cursor: null } });
    expect(lessonWords).toEqual({ ok: true, value: { records: [] } });
    expect(progress).toEqual({ ok: true, value: { progress: [] } });
    expect(sessions).toEqual({ ok: true, value: { sessions: [] } });
    expect(retention).toEqual({ ok: true, value: { available: [] } });
    expect(writing).toEqual({ ok: true, value: { receipts: [] } });
    expect(courseCertificates).toEqual({ ok: true, value: { certificates: [] } });
    expect(slmCertificates).toEqual({ ok: true, value: { certificates: [] } });
  });

  it("fails closed for synthetic learner reads and every state-changing operation", async () => {
    const service = createCoreServices().learning!;
    const results = await Promise.all([
      service.getRecovery({ level: 1 }),
      service.getRecoveryAssignment({ level: 1, lessonId: "source-catalog-only" }),
      service.getCourseCertificate({ verification_id: "synthetic-preview" }),
      service.getCertificationRequirements({ level: 1 }),
      service.getSlmCertificate({ certificateId: "synthetic-preview" }),
      service.saveProgress({ level: 1, word_id: "synthetic-preview", state: "LEARNING", expected_revision: 0 }),
      service.saveSession({}),
      service.assignRecovery({ level: 1 }),
      service.createWritingPractice({}),
      service.submitWritingAttempt({}),
      service.startAssessment({ level: 1, lesson_id: "source-catalog-only", kind: "initial", idempotency_key: "preview-only" }),
      service.getAssessment({ attempt_id: "synthetic-preview" }),
      service.saveAssessment({}),
      service.submitAssessment({ attempt_id: "synthetic-preview" }),
      service.startFinalExam({ level: 1, language: "en", idempotency_key: "preview-only" }),
      service.getFinalExam({ attempt_id: "synthetic-preview" }),
      service.saveFinalExamAnswer({}),
      service.submitFinalExam({ attempt_id: "synthetic-preview" }),
      service.issueSlmCertificate({ exam_id: "synthetic-preview", first_name: "Preview", last_name: "Only", confirm: true }),
    ]);

    expect(results.every((result) => !result.ok && result.error.kind === "unavailable")).toBe(true);
  });
});
