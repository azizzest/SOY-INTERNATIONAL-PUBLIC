import { describe, expect, it } from "vitest";
import type { JsonValue, LearningPort, Result } from "../../contracts/core";
import { guardLearningPort, MAX_RENDERED_WRITING_CELLS } from "../../src/platform/learning-boundary";

type GuardedMethod = "getLessonWords" | "startAssessment" | "getAssessment" | "startFinalExam" | "getFinalExam";

function portReturning(method: GuardedMethod, value: unknown): LearningPort {
  const responder = async (): Promise<Result<JsonValue>> => ({ ok: true, value: value as JsonValue });
  return Object.freeze({ [method]: responder }) as unknown as LearningPort;
}

async function readView(method: "getAssessment" | "getFinalExam", value: unknown) {
  const port = guardLearningPort(portReturning(method, value));
  return method === "getAssessment"
    ? port.getAssessment({ attempt_id: "attempt-public" })
    : port.getFinalExam({ attempt_id: "attempt-public" });
}

describe("CORE learning response boundary", () => {
  it("wraps frozen Worker adapter method tables without proxy invariant failures", async () => {
    const frozenPort = Object.freeze({
      async getProgress() { return { ok: true as const, value: { progress: [] } }; },
    }) as unknown as LearningPort;
    await expect(guardLearningPort(frozenPort).getProgress({ level: 1 })).resolves.toEqual({ ok: true, value: { progress: [] } });
  });

  it("preserves normal Worker question projections", async () => {
    const view = { attempt_id: "attempt-public", questions: { independent_writing: [{ word_id: "w1", prompt: "nǐ", writing_cells: 2 }] } };
    await expect(readView("getAssessment", view)).resolves.toEqual({ ok: true, value: view });
    await expect(readView("getFinalExam", view)).resolves.toEqual({ ok: true, value: view });
  });

  it.each(["correct_choice_id", "correct_option_id", "correct_index", "is_correct", "score_details", "grading_rubric"])(
    "rejects private question field %s through both assessment views",
    async (field) => {
      const view = { attempt_id: "attempt-public", questions: { hanzi_translation: [{ word_id: "w1", [field]: "private" }] } };
      for (const method of ["getAssessment", "getFinalExam"] as const) {
        const result = await readView(method, view);
        expect(result).toMatchObject({ ok: false, error: { kind: "decode" } });
      }
    },
  );

  it.each(["startAssessment", "getAssessment", "startFinalExam", "getFinalExam"] as const)(
    "rejects oversized writing grids through %s",
    async (method) => {
      const view = { attempt_id: "attempt-public", questions: { independent_writing: [{ word_id: "w1", writing_cells: Number.MAX_SAFE_INTEGER }] } };
      const port = guardLearningPort(portReturning(method, view));
      const result = method === "startAssessment"
        ? await port.startAssessment({ level: 1, lesson_id: "lesson-1", kind: "initial", idempotency_key: "key" })
        : method === "getAssessment"
          ? await port.getAssessment({ attempt_id: "attempt-public" })
          : method === "startFinalExam"
            ? await port.startFinalExam({ level: 1, language: "en", idempotency_key: "key" })
            : await port.getFinalExam({ attempt_id: "attempt-public" });
      expect(result).toMatchObject({ ok: false, error: { kind: "decode" } });
    },
  );

  it("rejects non-safe, non-positive, and over-ceiling cell counts", async () => {
    for (const writing_cells of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, MAX_RENDERED_WRITING_CELLS + 1]) {
      const view = { attempt_id: "attempt-public", questions: { independent_writing: [{ word_id: "w1", writing_cells }] } };
      await expect(readView("getAssessment", view)).resolves.toMatchObject({ ok: false, error: { kind: "decode" } });
    }
  });

  it("bounds lesson Hanzi before a writing pad can derive its grid size", async () => {
    const port = guardLearningPort(portReturning("getLessonWords", { records: [{ word_id: "w1", hanzi: "学".repeat(MAX_RENDERED_WRITING_CELLS + 1) }] }));
    await expect(port.getLessonWords({ level: 1, lessonId: "published-lesson" })).resolves.toMatchObject({ ok: false, error: { kind: "decode" } });
  });

  it("does not rewrite ordinary API errors", async () => {
    const port = Object.freeze({
      async getAssessment() { return { ok: false as const, error: { kind: "unauthenticated" as const } }; },
    }) as unknown as LearningPort;
    await expect(guardLearningPort(port).getAssessment({ attempt_id: "attempt-public" })).resolves.toEqual({ ok: false, error: { kind: "unauthenticated" } });
  });
});
