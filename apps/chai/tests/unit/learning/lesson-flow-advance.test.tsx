import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LessonFlow } from "../../../src/features/learning/LessonFlow";
import { lessonsForLevel } from "../../../src/features/learning/curriculum.mjs";
import { i18n } from "../../../src/platform/locale";
import type { WritingCells } from "../../../src/features/learning/HandwritingPad";
import { createElement } from "react";
import "../../../src/features/learning/register";

vi.mock("../../../src/features/learning/HanziQuizPad", () => ({
  HanziQuizPad: ({ disabled, onComplete }: { disabled?: boolean; onComplete(cells: WritingCells): void }) => createElement("button", {
    type: "button", disabled, onClick: () => onComplete([[[[100, 100], [200, 200]]]]),
  }, "Complete synthetic handwriting"),
}));

const lesson = lessonsForLevel(1)[0]!;
const words = [
  { word_id: "hsk1:canonical-001", hanzi: "你", pinyin: "nǐ", meanings: { en: "you", ru: "ты", tg: "ту" } },
  { word_id: "hsk1:canonical-002", hanzi: "好", pinyin: "hǎo", meanings: { en: "good", ru: "хорошо", tg: "хуб" } },
];

afterEach(async () => { await i18n.changeLanguage("en"); });

describe("Worker-gated lesson advancement", () => {
  it("keeps failed guided attempts on the same word and auto-advances after the third passed receipt", async () => {
    await i18n.changeLanguage("en");
    const service = {
      getSession: vi.fn(async () => ({ ok: true as const, value: { sessions: [{
        id: "session-advance", client_key: `learning_1_${lesson.lesson_id}`, level: 1, lesson_id: lesson.lesson_id,
        current_word_id: words[0]!.word_id, section: null, question_position: 0, answers: [], status: "in_progress" as const, revision: 1,
      }] } })),
      getWritingPractice: vi.fn(async () => ({ ok: true as const, value: { receipts: { [words[0]!.word_id]: { guided: 2, independent: null } } } })),
      saveSession: vi.fn(async () => ({ ok: true as const, value: { revision: 2 } })),
      createWritingPractice: vi.fn()
        .mockResolvedValueOnce({ ok: true, value: { grade: { outcome: "failed" }, receipt: { guided: 2, independent: null } } })
        .mockResolvedValueOnce({ ok: true, value: { grade: { outcome: "passed" }, receipt: { guided: 3, independent: null } } }),
    };
    render(<LessonFlow service={service} loadWritingReference={vi.fn(async () => ({ strokes: ["M 0 0 L 1 1"], medians: [[[100, 100], [200, 200]]] }))} level={1} lessonId={lesson.lesson_id} words={words} locale="en" lessonTitle="Lesson 001" onStartAssessment={vi.fn()} />);

    expect(await screen.findByText("Guided writing passes: 2 of 3")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Complete synthetic handwriting" }));
    expect(await screen.findByText("This attempt was not accepted. Try guided practice again.")).toBeVisible();
    expect(service.saveSession).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Next word" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Complete synthetic handwriting" }));
    expect(await screen.findByText("Word 2 of 2")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Independent handwriting" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next word" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Finish lesson" })).toBeNull();
    expect(service.saveSession).toHaveBeenCalledTimes(1);
    expect(service.saveSession).toHaveBeenCalledWith(expect.objectContaining({ current_word_id: words[1]!.word_id, question_position: 1 }));
  });

  it("reconciles a failed session save and retries progression without resubmitting accepted handwriting", async () => {
    await i18n.changeLanguage("en");
    const service = {
      getSession: vi.fn(async () => ({ ok: true as const, value: { sessions: [{
        id: "session-advance-retry", client_key: `learning_1_${lesson.lesson_id}`, level: 1, lesson_id: lesson.lesson_id,
        current_word_id: words[0]!.word_id, section: null, question_position: 0, answers: [], status: "in_progress" as const, revision: 1,
      }] } })),
      getWritingPractice: vi.fn()
        .mockResolvedValueOnce({ ok: true as const, value: { receipts: { [words[0]!.word_id]: { guided: 2, independent: null } } } })
        .mockResolvedValueOnce({ ok: true as const, value: { receipts: { [words[0]!.word_id]: { guided: 3, independent: null } } } })
        .mockResolvedValue({ ok: true as const, value: { receipts: {} } }),
      saveSession: vi.fn()
        .mockResolvedValueOnce({ ok: false as const, error: { kind: "network" as const, message: "connection interrupted" } })
        .mockResolvedValueOnce({ ok: true as const, value: { revision: 2 } }),
      createWritingPractice: vi.fn(async () => ({ ok: true as const, value: { grade: { outcome: "passed" }, receipt: { guided: 3, independent: null } } })),
    };
    render(<LessonFlow service={service} loadWritingReference={vi.fn(async () => ({ strokes: ["M 0 0 L 1 1"], medians: [[[100, 100], [200, 200]]] }))} level={1} lessonId={lesson.lesson_id} words={words} locale="en" lessonTitle="Lesson 001" onStartAssessment={vi.fn()} />);
    expect(await screen.findByText("Guided writing passes: 2 of 3")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Complete synthetic handwriting" }));
    const retryAdvance = await screen.findByRole("button", { name: "Try again" });
    expect(service.createWritingPractice).toHaveBeenCalledTimes(1);
    expect(service.saveSession).toHaveBeenCalledTimes(1);
    fireEvent.click(retryAdvance);
    expect(await screen.findByText("Word 2 of 2")).toBeVisible();
    expect(service.createWritingPractice).toHaveBeenCalledTimes(1);
    expect(service.saveSession).toHaveBeenCalledTimes(2);
  });
});
