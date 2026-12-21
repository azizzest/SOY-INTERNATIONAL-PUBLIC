import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LessonFlow } from "../../../src/features/learning/LessonFlow";
import { lessonsForLevel } from "../../../src/features/learning/curriculum.mjs";
import { i18n } from "../../../src/platform/locale";
import type { WritingReference } from "../../../src/platform/writing-reference";
import "../../../src/features/learning/register";

const lesson = lessonsForLevel(1)[0]!;
const words = [
  { word_id: "hsk1:canonical-001", hanzi: "你", pinyin: "nǐ", meanings: { en: "you", ru: "ты", tg: "ту" } },
  { word_id: "hsk1:canonical-002", hanzi: "好", pinyin: "hǎo", meanings: { en: "good", ru: "хорошо", tg: "хуб" } },
];

function makeService({ guided = 0, outcomes = [], omitPostReceipt = false }: {
  guided?: number;
  outcomes?: { outcome: "passed" | "failed"; guided: number; cell?: number; stroke?: number }[];
  omitPostReceipt?: boolean;
} = {}) {
  const receipt = { guided, independent: null as null };
  return {
    getSession: vi.fn(async () => ({ ok: true as const, value: { sessions: [{
      id: "synthetic-session", client_key: `learning_1_${lesson.lesson_id}`, level: 1, lesson_id: lesson.lesson_id,
      current_word_id: words[0]!.word_id, section: null, question_position: 0, answers: [], status: "in_progress" as const, revision: 1,
    }] } })),
    getWritingPractice: vi.fn(async () => ({ ok: true as const, value: { receipts: { [words[0]!.word_id]: { ...receipt } } } })),
    saveSession: vi.fn(async () => ({ ok: true as const, value: { revision: 2 } })),
    createWritingPractice: vi.fn(async () => {
      const next = outcomes.shift() ?? { outcome: "failed" as const, guided: receipt.guided };
      receipt.guided = next.guided;
      return { ok: true as const, value: { grade: { outcome: next.outcome, ...(next.cell === undefined ? {} : { cell: next.cell }), ...(next.stroke === undefined ? {} : { stroke: next.stroke }) }, ...(omitPostReceipt ? {} : { receipt: { guided: next.guided, independent: null } }) } };
    }),
  };
}

const reference: WritingReference = { strokes: ["M 0 0 L 1 1"], medians: [[[100, 100], [200, 200]]] };
const loadReference = vi.fn(async () => reference);
let quizRuns: { options: Record<string, (...args: never[]) => void>; quizStartStrokeNum: number }[];
function completeNextQuiz() {
  const quiz = quizRuns.at(-1);
  if (!quiz) throw new Error("Hanzi Writer quiz was not initialized");
  quiz.options.onCorrectStroke({ strokeNum: 0 } as never);
  quiz.options.onComplete();
}

beforeEach(() => {
  quizRuns = [];
  loadReference.mockClear();
  window.HanziWriter = {
    create() {
      return { quiz(options: Record<string, (...args: never[]) => void>) { quizRuns.push({ options, quizStartStrokeNum: Number(options.quizStartStrokeNum) }); }, cancelQuiz() {} };
    },
  };
});

afterEach(async () => { await i18n.changeLanguage("en"); delete window.HanziWriter; });

describe("LessonFlow server receipt handling", () => {
  it("submits only guided handwriting and uses the validated POST receipt", async () => {
    await i18n.changeLanguage("en");
    const service = makeService({ outcomes: [{ outcome: "passed", guided: 1 }] });
    render(<LessonFlow service={service} loadWritingReference={loadReference} level={1} lessonId={lesson.lesson_id} words={words} locale="en" lessonTitle="Lesson 001" onStartAssessment={vi.fn()} />);
    expect(await screen.findByText("Guided writing passes: 0 of 3")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Independent handwriting" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip independent writing" })).toBeNull();
    await screen.findByText("Character 1 of 1");
    await waitFor(() => expect(quizRuns.length).toBeGreaterThan(0));
    act(() => completeNextQuiz());
    expect(await screen.findByText("Guided writing passes: 1 of 3")).toBeVisible();
    expect(service.createWritingPractice).toHaveBeenCalledWith(expect.objectContaining({ mode: "guided", cells: expect.any(Array) }));
    expect(service.createWritingPractice.mock.calls[0]![0]).not.toHaveProperty("skip");
    expect(service.getWritingPractice).toHaveBeenCalledTimes(1);
    expect(service.saveSession).not.toHaveBeenCalled();
  });

  it("clears a reused trace and allows a fresh guided attempt without advancing", async () => {
    await i18n.changeLanguage("en");
    const service = makeService();
    service.createWritingPractice = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: { kind: "http", status: 409, code: "writing_trace_reused" } })
      .mockResolvedValueOnce({ ok: true, value: { grade: { outcome: "passed" }, receipt: { guided: 1, independent: null } } });
    render(<LessonFlow service={service} loadWritingReference={loadReference} level={1} lessonId={lesson.lesson_id} words={words} locale="en" lessonTitle="Lesson 001" onStartAssessment={vi.fn()} />);
    await screen.findByText("Guided writing passes: 0 of 3");
    await waitFor(() => expect(quizRuns.length).toBeGreaterThan(0));
    const initial = quizRuns.length;
    act(() => completeNextQuiz());
    expect(await screen.findByRole("alert")).toHaveTextContent("This handwriting trace was already counted");
    expect(screen.getByText("Guided writing passes: 0 of 3")).toBeVisible();
    await waitFor(() => expect(quizRuns.length).toBeGreaterThan(initial));
    act(() => completeNextQuiz());
    expect(await screen.findByText("Guided writing passes: 1 of 3")).toBeVisible();
    expect(service.createWritingPractice).toHaveBeenCalledTimes(2);
    expect(service.saveSession).not.toHaveBeenCalled();
  });

  it("falls back to GET when a compatible server response omits the receipt", async () => {
    await i18n.changeLanguage("en");
    const service = makeService({ omitPostReceipt: true, outcomes: [{ outcome: "passed", guided: 1 }] });
    render(<LessonFlow service={service} loadWritingReference={loadReference} level={1} lessonId={lesson.lesson_id} words={words} locale="en" lessonTitle="Lesson 001" onStartAssessment={vi.fn()} />);
    await screen.findByText("Character 1 of 1");
    await waitFor(() => expect(quizRuns.length).toBeGreaterThan(0));
    act(() => completeNextQuiz());
    expect(await screen.findByText("Guided writing passes: 1 of 3")).toBeVisible();
    expect(service.getWritingPractice).toHaveBeenCalledTimes(2);
  });

  it("replays the identical POST when a passed grade is followed by a stale receipt GET", async () => {
    await i18n.changeLanguage("en");
    const service = makeService();
    service.getWritingPractice = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { receipts: { [words[0]!.word_id]: { guided: 0, independent: null } } } })
      .mockResolvedValueOnce({ ok: true, value: { receipts: { [words[0]!.word_id]: { guided: 0, independent: null } } } });
    service.createWritingPractice = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { grade: { outcome: "passed" } } })
      .mockResolvedValueOnce({ ok: true, value: { duplicate: true, grade: { outcome: "passed" }, receipt: { guided: 1, independent: null } } });

    render(<LessonFlow service={service} loadWritingReference={loadReference} level={1} lessonId={lesson.lesson_id} words={words} locale="en" lessonTitle="Lesson 001" onStartAssessment={vi.fn()} />);
    expect(await screen.findByText("Guided writing passes: 0 of 3")).toBeVisible();
    await screen.findByText("Character 1 of 1");
    await waitFor(() => expect(quizRuns.length).toBeGreaterThan(0));
    await waitFor(() => expect(quizRuns.length).toBeGreaterThan(0));
    act(() => completeNextQuiz());

    expect(await screen.findByText("Guided writing passes: 1 of 3")).toBeVisible();
    expect(service.createWritingPractice).toHaveBeenCalledTimes(2);
    expect(service.createWritingPractice.mock.calls[1]![0]).toEqual(service.createWritingPractice.mock.calls[0]![0]);
    expect(service.getWritingPractice).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("This attempt was not accepted. Try guided practice again.")).toBeNull();
  });

  it("keeps the pending request when a replay receipt is still stale", async () => {
    await i18n.changeLanguage("en");
    const service = makeService();
    service.getWritingPractice = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { receipts: { [words[0]!.word_id]: { guided: 0, independent: null } } } })
      .mockResolvedValueOnce({ ok: true, value: { receipts: { [words[0]!.word_id]: { guided: 0, independent: null } } } });
    service.createWritingPractice = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { grade: { outcome: "passed" } } })
      .mockResolvedValueOnce({ ok: true, value: { duplicate: true, grade: { outcome: "passed" }, receipt: { guided: 0, independent: null } } })
      .mockResolvedValueOnce({ ok: true, value: { duplicate: true, grade: { outcome: "passed" }, receipt: { guided: 1, independent: null } } });

    render(<LessonFlow service={service} loadWritingReference={loadReference} level={1} lessonId={lesson.lesson_id} words={words} locale="en" lessonTitle="Lesson 001" onStartAssessment={vi.fn()} />);
    await screen.findByText("Character 1 of 1");
    await waitFor(() => expect(quizRuns.length).toBeGreaterThan(0));
    act(() => completeNextQuiz());
    const retry = await screen.findByRole("button", { name: "Retry the same handwriting check" });
    expect(screen.getByText("Guided writing passes: 0 of 3")).toBeVisible();
    const originalRequest = service.createWritingPractice.mock.calls[0]![0];
    expect(service.createWritingPractice.mock.calls[1]![0]).toEqual(originalRequest);

    fireEvent.click(retry);
    expect(await screen.findByText("Guided writing passes: 1 of 3")).toBeVisible();
    expect(service.createWritingPractice).toHaveBeenCalledTimes(3);
    expect(service.createWritingPractice.mock.calls[2]![0]).toEqual(originalRequest);
  });

  it("auto-advances after three passed guided receipts and has no manual or independent stage", async () => {
    await i18n.changeLanguage("en");
    const service = makeService({ outcomes: [
      { outcome: "passed", guided: 1 },
      { outcome: "failed", guided: 1 },
      { outcome: "passed", guided: 2 },
      { outcome: "passed", guided: 3 },
    ] });
    render(<LessonFlow service={service} loadWritingReference={loadReference} level={1} lessonId={lesson.lesson_id} words={words.slice(0, 1)} locale="en" lessonTitle="Lesson 001" onStartAssessment={vi.fn()} />);
    const attempts = [
      { count: 1, status: "Your handwriting was accepted." },
      { count: 1, status: "This attempt was not accepted. Try guided practice again." },
      { count: 2, status: "Your handwriting was accepted." },
    ];
    for (const [index, attempt] of attempts.entries()) {
      await vi.waitFor(() => expect(quizRuns.length).toBeGreaterThan(index));
      act(() => completeNextQuiz());
      expect(await screen.findByText(attempt.status)).toBeVisible();
      expect(await screen.findByText(`Guided writing passes: ${attempt.count} of 3`)).toBeVisible();
    }
    await vi.waitFor(() => expect(quizRuns).toHaveLength(4));
    act(() => completeNextQuiz());
    expect(await screen.findByText("Lesson 001 is complete.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Independent handwriting" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip independent writing" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next word" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Finish lesson" })).toBeNull();
    expect(service.createWritingPractice).toHaveBeenCalledTimes(4);
    expect(service.saveSession).toHaveBeenCalledTimes(1);
    expect(service.saveSession).toHaveBeenCalledWith(expect.objectContaining({ answers: [{ phase: "complete" }] }));
  });

  it("resumes at the Worker-identified failed stroke without changing the Worker-owned receipt", async () => {
    await i18n.changeLanguage("en");
    const service = makeService({ outcomes: [
      { outcome: "failed", guided: 0, cell: 0, stroke: 0 },
      { outcome: "passed", guided: 1 },
    ] });
    render(<LessonFlow service={service} loadWritingReference={loadReference} level={1} lessonId={lesson.lesson_id} words={words} locale="en" lessonTitle="Lesson 001" onStartAssessment={vi.fn()} />);
    await screen.findByText("Character 1 of 1");
    await waitFor(() => expect(quizRuns.length).toBeGreaterThan(0));
    act(() => completeNextQuiz());
    expect(await screen.findByText("This attempt was not accepted. Try guided practice again.")).toBeVisible();
    await vi.waitFor(() => expect(quizRuns).toHaveLength(2));
    expect(quizRuns[1]!.quizStartStrokeNum).toBe(0);
    expect(await screen.findByText("Guided writing passes: 0 of 3")).toBeVisible();
    act(() => completeNextQuiz());
    expect(await screen.findByText("Guided writing passes: 1 of 3")).toBeVisible();
    expect(service.createWritingPractice).toHaveBeenCalledTimes(2);
  });

  it("retries an ambiguous submission with the same idempotency key and exact input", async () => {
    await i18n.changeLanguage("en");
    const replies = [
      { ok: false as const, error: { kind: "network" as const, message: "connection interrupted" } },
      { ok: true as const, value: { grade: { outcome: "passed" }, receipt: { guided: 1, independent: null } } },
    ];
    const service = { ...makeService(), createWritingPractice: vi.fn(async () => replies.shift()!) };
    render(<LessonFlow service={service} loadWritingReference={loadReference} level={1} lessonId={lesson.lesson_id} words={words} locale="en" lessonTitle="Lesson 001" onStartAssessment={vi.fn()} />);
    await screen.findByText("Character 1 of 1");
    await waitFor(() => expect(quizRuns.length).toBeGreaterThan(0));
    act(() => completeNextQuiz());
    const retry = await screen.findByRole("button", { name: "Retry the same handwriting check" });
    expect(screen.getByRole("button", { name: "Clear handwriting" })).toBeDisabled();
    const first = service.createWritingPractice.mock.calls[0]![0];
    act(() => completeNextQuiz());
    expect(service.createWritingPractice).toHaveBeenCalledTimes(1);
    fireEvent.click(retry);
    expect(await screen.findByText("Your handwriting was accepted.")).toBeVisible();
    expect(service.createWritingPractice.mock.calls[1]![0]).toEqual(first);
  });
});
