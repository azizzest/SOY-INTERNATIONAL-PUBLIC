import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AudioPort, ApprovedAudioManifestEntry, WordId } from "../../../contracts/core";
import { LearningWorkspace } from "../../../src/features/learning/LearningWorkspace";
import { lessonsForLevel } from "../../../src/features/learning/curriculum.mjs";
import { i18n } from "../../../src/platform/locale";
import type { WritingReference } from "../../../src/platform/writing-reference";

const words = [
  { word_id: "hsk1:canonical-001", hanzi: "你", pinyin: "nǐ", meanings: { en: "you", ru: "ты", tg: "ту" } },
  { word_id: "hsk1:canonical-002", hanzi: "好", pinyin: "hǎo", meanings: { en: "good", ru: "хорошо", tg: "хуб" } },
];

function makeService() {
  return {
    getCurriculumWords: vi.fn(async ({ cursor }: { cursor?: string }) => ({
      ok: true as const,
      value: cursor
        ? { records: [words[1]], next_cursor: null }
        : { records: [words[0]], next_cursor: "opaque-page-token" },
    })),
  };
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await i18n.changeLanguage("en");
  delete window.HanziWriter;
});

describe("LearningWorkspace", () => {
  it.each(["en", "ru", "tg"])("renders all eight workspace destinations with accessible labels in %s", async (language) => {
    await i18n.changeLanguage(language);
    render(<LearningWorkspace service={makeService()} initialLevel={1} />);
    const navigation = screen.getByRole("group", { name: i18n.t("page.title", { ns: "learning" }) });
    const buttons = within(navigation).getAllByRole("button");
    expect(buttons).toHaveLength(8);
    expect(buttons.every((button) => button.textContent?.trim())).toBe(true);
    for (const button of buttons) expect(button).toBeVisible();
  });

  it("renders ungraded Listening practice from the approved lesson manifest", async () => {
    const lesson = lessonsForLevel(1)[0]!;
    const canonicalWordId = lesson.word_ids[0]! as WordId;
    const entry: ApprovedAudioManifestEntry = {
      word_id: canonicalWordId,
      language: "zh",
      pronunciation_type: "lexical",
      sha256: "a".repeat(64),
      bytes: 42,
      media_type: "audio/mpeg",
      url: `/api/v1/slm/audio/1/${canonicalWordId}`,
    };
    const audio: AudioPort = {
      gate: "approved",
      canPlay: vi.fn((wordId) => wordId === canonicalWordId),
      loadManifest: vi.fn(async () => ({ ok: true as const, value: [entry] })),
      requestPlayback: vi.fn(async () => ({ ok: true as const, value: entry })),
    };
    const service = {
      ...makeService(),
      getLessonWords: vi.fn(async () => ({ ok: true as const, value: { records: [{ word_id: canonicalWordId, hanzi: "字", pinyin: "zì" }] } })),
    };
    render(<LearningWorkspace service={service} audio={audio} initialLevel={1} initialLessonId={lesson.lesson_id} initialView="listening" />);

    expect(await screen.findByText("字")).toBeVisible();
    expect(audio.loadManifest).toHaveBeenCalledWith({ level: 1, lesson_id: lesson.lesson_id }, expect.any(AbortSignal));
    expect(await screen.findByRole("button", { name: "Play pronunciation" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /submit|check answer|grade/i })).toBeNull();
  });

  it("follows route-selected workspace views without DOM-driven clicks", () => {
    const onSelectionChange = vi.fn();
    const { rerender } = render(<LearningWorkspace service={makeService()} initialLevel={1} initialView="review" onSelectionChange={onSelectionChange} />);
    expect(screen.getByRole("button", { name: "Review" })).toHaveAttribute("aria-pressed", "true");
    rerender(<LearningWorkspace service={makeService()} initialLevel={2} initialView="certificates" onSelectionChange={onSelectionChange} />);
    expect(screen.getByRole("button", { name: "Certificates" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("combobox", { name: "Choose HSK level" })).toHaveValue("2");
    expect(onSelectionChange).toHaveBeenLastCalledWith({ level: 2, lessonId: null });
  });

  it("opens the lesson stage only when route state includes a canonical lesson", () => {
    const lesson = lessonsForLevel(1)[0]!;
    const { rerender } = render(<LearningWorkspace service={null} initialLevel={1} initialView="lesson" />);
    expect(screen.getByRole("heading", { name: "Vocabulary" })).toBeVisible();
    rerender(<LearningWorkspace service={null} initialLevel={1} initialLessonId={lesson.lesson_id} initialView="lesson" />);
    expect(screen.getByRole("heading", { name: "Lesson" })).toBeVisible();
  });

  it.each([["cards", "Flashcards"], ["flashcards", "Flashcards"], ["radicals", "Radicals"]] as const)("supports route-selected %s view", (view, label) => {
    render(<LearningWorkspace service={null} initialLevel={1} initialView={view} />);
    expect(screen.getByRole("button", { name: label })).toHaveAttribute("aria-pressed", "true");
  });

  it("reports canonical tab changes and does not echo route-provided views", () => {
    const onViewChange = vi.fn();
    const { rerender } = render(<LearningWorkspace service={null} initialLevel={1} initialView="review" onViewChange={onViewChange} />);
    expect(onViewChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Flashcards" }));
    expect(onViewChange).toHaveBeenLastCalledWith("cards");
    rerender(<LearningWorkspace service={null} initialLevel={1} initialView="flashcards" onViewChange={onViewChange} />);
    expect(screen.getByRole("button", { name: "Flashcards" })).toHaveAttribute("aria-pressed", "true");
    expect(onViewChange).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Radicals" }));
    expect(onViewChange).toHaveBeenLastCalledWith("radicals");
  });

  it("loads and paginates source records while preserving canonical word IDs and opaque cursors", async () => {
    const service = makeService();
    render(<LearningWorkspace service={service} initialLevel={1} />);

    expect(await screen.findByText("你")).toBeVisible();
    expect(document.querySelector('[data-word-id="hsk1:canonical-001"]')).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load more vocabulary" }));
    expect(await screen.findByText("好")).toBeVisible();
    expect(document.querySelector('[data-word-id="hsk1:canonical-002"]')).toBeInTheDocument();
    expect(service.getCurriculumWords).toHaveBeenNthCalledWith(1, { level: 1, limit: 50 }, expect.any(AbortSignal));
    expect(service.getCurriculumWords).toHaveBeenNthCalledWith(2, { level: 1, cursor: "opaque-page-token", limit: 50 }, expect.any(AbortSignal));
  });

  it.each([
    ["en", "Choose a lesson", "Lesson 001"],
    ["ru", "Выбрать урок", "Урок 001"],
    ["tg", "Интихоби дарс", "Дарси 001"],
  ])("lists only source-published lesson IDs with localized titles in %s", async (language, selectorName, firstTitle) => {
    await i18n.changeLanguage(language);
    render(<LearningWorkspace service={makeService()} initialLevel={1} />);
    const selector = screen.getByRole("combobox", { name: selectorName });
    const activeLessons = lessonsForLevel(1);
    expect(selector.querySelectorAll("option")).toHaveLength(activeLessons.length + 1);
    expect(screen.getByRole("option", { name: firstTitle })).toHaveValue(activeLessons[0].lesson_id);
    expect([...selector.querySelectorAll("option")].slice(1).map((option) => option.value)).toEqual(activeLessons.map((lesson) => lesson.lesson_id));
  });

  it("fetches selected lesson content with its canonical ID and does not substitute curriculum rows", async () => {
    const lesson = lessonsForLevel(1)[0];
    const canonicalWordId = lesson.word_ids[0];
    const service = {
      ...makeService(),
      getLessonWords: vi.fn(async () => ({ ok: true as const, value: { records: [{ word_id: canonicalWordId, hanzi: "字" }] } })),
    };
    render(<LearningWorkspace service={service} initialLevel={1} />);

    fireEvent.change(screen.getByRole("combobox", { name: "Choose a lesson" }), { target: { value: lesson.lesson_id } });
    await screen.findByText("字");
    expect(service.getLessonWords).toHaveBeenCalledWith({ level: 1, lessonId: lesson.lesson_id, signal: expect.any(AbortSignal) });
    expect(document.querySelector(`[data-word-id="${canonicalWordId}"]`)).toBeInTheDocument();
    expect(document.querySelector('[data-word-id="hsk1:canonical-001"]')).toBeNull();
  });

  it("starts lesson session recovery while canonical lesson words are still loading", async () => {
    const lesson = lessonsForLevel(1)[0]!;
    let resolveWords: ((result: { ok: true; value: { records: Array<{ word_id: string; hanzi: string }> } }) => void) | undefined;
    const getLessonWords = vi.fn(() => new Promise<{ ok: true; value: { records: Array<{ word_id: string; hanzi: string }> } }>((resolve) => { resolveWords = resolve; }));
    const getSession = vi.fn(async () => ({ ok: true as const, value: { sessions: [] } }));
    const service = {
      ...makeService(), getLessonWords, getSession,
      saveSession: vi.fn(async () => ({ ok: true as const, value: { revision: 1, id: "session-1" } })),
      getWritingPractice: vi.fn(async () => ({ ok: true as const, value: { receipts: {} } })),
      createWritingPractice: vi.fn(),
    };
    render(<LearningWorkspace service={service} initialLevel={1} initialLessonId={lesson.lesson_id} initialView="lesson" />);
    await vi.waitFor(() => {
      expect(getLessonWords).toHaveBeenCalledWith(expect.objectContaining({ level: 1, lessonId: lesson.lesson_id }));
      expect(getSession).toHaveBeenCalledWith(expect.objectContaining({ client_key: `learning_v1_1_${lesson.lesson_id}` }), expect.any(AbortSignal));
    });
    expect(screen.getByRole("status")).toBeVisible();
    resolveWords?.({ ok: true, value: { records: [{ word_id: lesson.word_ids[0]!, hanzi: "字" }] } });
    expect(await screen.findByRole("button", { name: "Begin lesson" })).toBeVisible();
  });

  it("keeps lesson loading and empty/error states tied to the Worker response", async () => {
    const lesson = lessonsForLevel(1)[0];
    let resolveLesson: ((result: { ok: true; value: { records: Array<{ word_id: string; hanzi: string }> } }) => void) | undefined;
    const getLessonWords = vi.fn(() => new Promise<{ ok: true; value: { records: Array<{ word_id: string; hanzi: string }> } }>((resolve) => { resolveLesson = resolve; }));
    const initialRender = render(<LearningWorkspace service={{ ...makeService(), getLessonWords }} initialLevel={1} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Choose a lesson" }), { target: { value: lesson.lesson_id } });
    expect(screen.getByRole("status")).toHaveTextContent("Loading vocabulary…");
    resolveLesson?.({ ok: true, value: { records: [] } });
    expect(await screen.findByText("No vocabulary is available for this level.")).toBeVisible();
    initialRender.unmount();

    const errorService = {
      ...makeService(),
      getLessonWords: vi.fn(async () => ({ ok: false as const, error: { status: 503 } })),
    };
    const errorRender = render(<LearningWorkspace service={errorService} initialLevel={1} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Choose a lesson" }), { target: { value: lesson.lesson_id } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Learning information could not be loaded. Try again.");
    expect(errorService.getCurriculumWords).toHaveBeenCalledTimes(1);
    expect(errorService.getLessonWords).toHaveBeenCalledTimes(1);
    errorRender.unmount();
  });

  it("starts a delayed assessment from a Worker retention row without submitting it", async () => {
    const lessonId = lessonsForLevel(1)[0].lesson_id;
    const service = {
      ...makeService(),
      getRetention: vi.fn(async () => ({ ok: true as const, value: { available: [{ lesson_id: lessonId, status: "scheduled", attempt_id: null }] } })),
      startAssessment: vi.fn(async () => ({ ok: true as const, value: {
        attempt_id: "review-attempt-1", kind: "delayed", lesson_id: lessonId, level: 1, status: "in_progress", section: "hanzi_translation", question_position: 0, revision: 1,
        questions: { hanzi_translation: [{ word_id: "review-word", prompt: "你", options: ["you", "I"] }], pinyin_hanzi: [], independent_writing: [] }, answers: {}, result: null,
      } })),
      getAssessment: vi.fn(), saveAssessment: vi.fn(), submitAssessment: vi.fn(),
    };
    render(<LearningWorkspace service={service} initialLevel={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(await screen.findByText("Review records returned: 1")).toBeVisible();
    expect(service.getRetention).toHaveBeenCalledWith({ level: 1, signal: expect.any(AbortSignal) });
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start review" }));
    expect(await screen.findByText("Hanzi recognition")).toBeVisible();
    expect(service.startAssessment).toHaveBeenCalledWith(expect.objectContaining({ level: 1, lesson_id: lessonId, kind: "delayed", idempotency_key: expect.any(String), language: "en" }));
    expect(service.submitAssessment).not.toHaveBeenCalled();
  });

  it("resumes an in-progress delayed assessment by its Worker attempt ID", async () => {
    const lessonId = lessonsForLevel(1)[0].lesson_id;
    const attemptId = "review-attempt-active";
    const service = {
      ...makeService(),
      startAssessment: vi.fn(),
      getRetention: vi.fn(async () => ({ ok: true as const, value: { available: [{ lesson_id: lessonId, status: "in_progress" as const, attempt_id: attemptId }] } })),
      getAssessment: vi.fn(async () => ({ ok: true as const, value: {
        attempt_id: attemptId, kind: "delayed", lesson_id: lessonId, level: 1, status: "in_progress", section: "hanzi_translation", question_position: 0, revision: 3,
        questions: { hanzi_translation: [{ word_id: "review-word-active", prompt: "你", options: ["you", "I"] }], pinyin_hanzi: [], independent_writing: [] }, answers: {}, result: null,
      } })),
      saveAssessment: vi.fn(),
      submitAssessment: vi.fn(),
    };
    render(<LearningWorkspace service={service} initialLevel={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    fireEvent.click(await screen.findByRole("button", { name: "Resume review" }));
    expect(await screen.findByText("Hanzi recognition")).toBeVisible();
    expect(service.getAssessment).toHaveBeenCalledWith({ attempt_id: attemptId, signal: expect.any(AbortSignal) });
  });

  it("creates and opens a recovery lesson using only the Worker returned ID and words", async () => {
    const lessonId = "recovery-worker-123";
    const recoveryWord = { word_id: "hsk1:worker-word", hanzi: "字", pinyin: "zì", meanings: { en: "character", ru: "иероглиф", tg: "ҳарф" } };
    const assignment = { lesson: { lesson_id: lessonId, status: "assigned", title: { en: "Recovery", ru: "Повтор", tg: "Такрор" }, word_ids: [recoveryWord.word_id] }, records: [recoveryWord] };
    const service = {
      ...makeService(),
      getRecovery: vi.fn(async () => ({ ok: true as const, value: { can_generate: true, active: null, eligible_count: 12, regular_lessons_complete: true, retention: [] } })),
      assignRecovery: vi.fn(async () => ({ ok: true as const, value: { existing: false, lesson_id: lessonId, word_count: 1 } })),
      getRecoveryAssignment: vi.fn(async () => ({ ok: true as const, value: assignment })),
      getLessonWords: vi.fn(), getSession: vi.fn(async () => ({ ok: true as const, value: { sessions: [] } })),
      getWritingPractice: vi.fn(async () => ({ ok: true as const, value: { receipts: {} } })),
      saveSession: vi.fn(), createWritingPractice: vi.fn(),
    };
    render(<LearningWorkspace service={service} initialLevel={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Recovery" }));
    fireEvent.click(await screen.findByRole("button", { name: "Create recovery assignment" }));
    expect(await screen.findByText("Lesson ID: recovery-worker-123")).toBeVisible();
    expect(screen.getByText("字")).toBeVisible();
    expect(service.assignRecovery).toHaveBeenCalledWith({ level: 1 });
    expect(service.getRecoveryAssignment).toHaveBeenCalledWith({ lessonId, level: 1 });
    expect(service.getLessonWords).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open recovery lesson" }));
    expect(await screen.findByRole("region", { name: "Recovery" })).toBeVisible();
    expect(service.getSession).toHaveBeenCalledWith({ client_key: `learning_v1_1_${lessonId}` }, expect.any(AbortSignal));
  });

  it("starts and resumes lessons with canonical IDs and Worker revision state", async () => {
    const lesson = lessonsForLevel(1)[0];
    const lessonWord = { word_id: lesson.word_ids[1], hanzi: "好", pinyin: "hǎo", meanings: { en: "good", ru: "хорошо", tg: "хуб" } };
    const service = {
      ...makeService(),
      getLessonWords: vi.fn(async () => ({ ok: true as const, value: { records: [words[0], lessonWord] } })),
      getSession: vi.fn(async () => ({ ok: true as const, value: { sessions: [{ id: "session-1", client_key: `learning_v1_1_${lesson.lesson_id}`, level: 1, lesson_id: lesson.lesson_id, current_word_id: lessonWord.word_id, section: null, question_position: 1, answers: [], status: "in_progress", revision: 4 }] } })),
      getWritingPractice: vi.fn(async () => ({ ok: true as const, value: { receipts: { [lessonWord.word_id]: { guided: 2, independent: null } } } })),
      saveSession: vi.fn(), createWritingPractice: vi.fn(),
    };
    render(<LearningWorkspace service={service} initialLevel={1} initialLessonId={lesson.lesson_id} />);
    await screen.findByText("好");
    fireEvent.click(screen.getByRole("button", { name: "Lesson" }));
    expect(await screen.findByText("Word 2 of 2")).toBeVisible();
    expect(service.getSession).toHaveBeenCalledWith({ client_key: `learning_v1_1_${lesson.lesson_id}` }, expect.any(AbortSignal));
    expect(service.getWritingPractice).toHaveBeenCalledWith({ session_id: "session-1", word_id: lessonWord.word_id, signal: expect.any(AbortSignal) });
    expect(await screen.findByText("Guided writing passes: 2 of 3")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Independent handwriting" })).toBeNull();
    expect(service.saveSession).not.toHaveBeenCalled();
  });

  it("creates a resumable session and submits complete writing to the Worker without local grading", async () => {
    const lesson = lessonsForLevel(1)[0];
    const lessonWord = { word_id: lesson.word_ids[0], hanzi: "你", pinyin: "nǐ", meanings: { en: "you", ru: "ты", tg: "ту" } };
    const service = {
      ...makeService(),
      getLessonWords: vi.fn(async () => ({ ok: true as const, value: { records: [lessonWord] } })),
      getSession: vi.fn(async () => ({ ok: true as const, value: { sessions: [] } })),
      saveSession: vi.fn(async () => ({ ok: true as const, value: { ok: true, id: "session-created", revision: 1 } })),
      getWritingPractice: vi.fn()
        .mockResolvedValueOnce({ ok: true, value: { receipts: {} } })
        .mockResolvedValueOnce({ ok: true, value: { receipts: { [lessonWord.word_id]: { guided: 1, independent: null } } } }),
      createWritingPractice: vi.fn(async () => ({ ok: true as const, value: { grade: { outcome: "passed", version: "worker-only" } } })),
    };
    let quizOptions: Record<string, (...args: never[]) => void> | undefined;
    window.HanziWriter = { create: () => ({ quiz(options: Record<string, (...args: never[]) => void>) { quizOptions = options; }, cancelQuiz() {} }) };
    const reference: WritingReference = { strokes: ["M 0 0 L 1 1"], medians: [[[100, 100], [200, 200]]] };
    render(<LearningWorkspace service={service} loadWritingReference={async () => reference} initialLevel={1} initialLessonId={lesson.lesson_id} />);
    await screen.findByText("你");
    fireEvent.click(screen.getByRole("button", { name: "Lesson" }));
    fireEvent.click(await screen.findByRole("button", { name: "Begin lesson" }));
    expect(await screen.findByText("Guided writing passes: 0 of 3")).toBeVisible();
    await screen.findByText("Character 1 of 1");
    expect(quizOptions).toBeDefined();
    act(() => {
      quizOptions!.onCorrectStroke({ strokeNum: 0 } as never);
      quizOptions!.onComplete();
    });
    await screen.findByText("Your handwriting was accepted.");
    expect(service.saveSession).toHaveBeenCalledWith({
      client_key: `learning_v1_1_${lesson.lesson_id}`, level: 1, lesson_id: lesson.lesson_id,
      current_word_id: lessonWord.word_id, section: null, question_position: 0, answers: [], expected_revision: 0,
    });
    expect(service.createWritingPractice).toHaveBeenCalledWith(expect.objectContaining({
      level: 1, session_id: "session-created", word_id: lessonWord.word_id, mode: "guided", cells: expect.any(Array),
    }));
    const submitted = service.createWritingPractice.mock.calls[0][0] as { cells: number[][][][] };
    expect(submitted.cells).toHaveLength(1);
    delete window.HanziWriter;
    expect(service.getWritingPractice).toHaveBeenCalledTimes(2);
  });

  it("automatically advances a resumed lesson after the Worker confirms three guided passes", async () => {
    const lesson = lessonsForLevel(1)[0];
    const lessonWord = { word_id: lesson.word_ids[0], hanzi: "你", meanings: { en: "you", ru: "ты", tg: "ту" } };
    const service = {
      ...makeService(),
      getLessonWords: vi.fn(async () => ({ ok: true as const, value: { records: [lessonWord] } })),
      getSession: vi.fn(async () => ({ ok: true as const, value: { sessions: [{ id: "session-resume-complete", client_key: `learning_v1_1_${lesson.lesson_id}`, level: 1, lesson_id: lesson.lesson_id, current_word_id: lessonWord.word_id, section: null, question_position: 0, answers: [], status: "in_progress", revision: 2 }] } })),
      getWritingPractice: vi.fn(async () => ({ ok: true as const, value: { receipts: { [lessonWord.word_id]: { guided: 3, independent: null } } } })),
      createWritingPractice: vi.fn(),
      saveSession: vi.fn(async () => ({ ok: true as const, value: { ok: true, revision: 3 } })),
    };
    render(<LearningWorkspace service={service} initialLevel={1} initialLessonId={lesson.lesson_id} />);
    await screen.findByText("你");
    fireEvent.click(screen.getByRole("button", { name: "Lesson" }));
    expect(await screen.findByText("Lesson 001 is complete.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Independent handwriting" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip independent writing" })).toBeNull();
    expect(service.createWritingPractice).not.toHaveBeenCalled();
    expect(service.saveSession).toHaveBeenCalledWith(expect.objectContaining({
      level: 1, lesson_id: lesson.lesson_id, current_word_id: lessonWord.word_id,
      answers: [{ phase: "complete" }], expected_revision: 2,
    }));
  });

  it("saves three legacy assessment sections and displays only the Worker result", async () => {
    const lesson = lessonsForLevel(1)[0];
    const questionSets = {
      hanzi_translation: [{ word_id: "w1", prompt: "你", options: ["you", "I"] }],
      pinyin_hanzi: [{ word_id: "w1", prompt: "nǐ", options: ["你", "我"] }],
      independent_writing: [{ word_id: "w1", prompt: "nǐ", meaning: "you", writing_cells: 1 }],
    };
    const attempt = (section: "hanzi_translation" | "pinyin_hanzi" | "independent_writing", position: number, revision: number) => ({
      attempt_id: "assessment-1", kind: "initial", lesson_id: lesson.lesson_id, level: 1, status: "in_progress", section, question_position: position, revision, questions: questionSets, answers: {}, result: null,
    });
    const service = {
      ...makeService(),
      getLessonWords: vi.fn(async () => ({ ok: true as const, value: { records: [words[0]] } })),
      getSession: vi.fn(async () => ({ ok: true as const, value: { sessions: [{ id: "lesson-session", client_key: `learning_v1_1_${lesson.lesson_id}`, level: 1, lesson_id: lesson.lesson_id, current_word_id: words[0].word_id, section: null, question_position: 0, answers: [{ phase: "complete" }], status: "completed", revision: 2 }] } })),
      getWritingPractice: vi.fn(async () => ({ ok: true as const, value: { receipts: {} } })),
      saveSession: vi.fn(), createWritingPractice: vi.fn(),
      startAssessment: vi.fn(async () => ({ ok: true as const, value: attempt("hanzi_translation", 0, 1) })),
      getAssessment: vi.fn(),
      saveAssessment: vi.fn()
        .mockResolvedValueOnce({ ok: true, value: attempt("hanzi_translation", 1, 2) })
        .mockResolvedValueOnce({ ok: true, value: attempt("pinyin_hanzi", 1, 3) })
        .mockResolvedValueOnce({ ok: true, value: attempt("independent_writing", 1, 4) }),
      submitAssessment: vi.fn(async () => ({ ok: true as const, value: { attempt_id: "assessment-1", passed: true, score: { server: true }, word_labels: [], completed_at: 123 } })),
    };
    render(<LearningWorkspace service={service} initialLevel={1} initialLessonId={lesson.lesson_id} />);
    await screen.findByText("你");
    fireEvent.click(screen.getByRole("button", { name: "Lesson" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start assessment" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start assessment" }));
    fireEvent.click(await screen.findByRole("radio", { name: "you" }));
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    expect(await screen.findByText("Pinyin recognition")).toBeVisible();
    fireEvent.click(await screen.findByRole("radio", { name: "你" }));
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    expect(await screen.findByText("Independent handwriting")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Skip handwriting" }));
    fireEvent.click(await screen.findByRole("button", { name: "Submit assessment" }));
    expect(await screen.findByText("Assessment passed.")).toBeVisible();
    expect(service.startAssessment).toHaveBeenCalledWith(expect.objectContaining({ level: 1, lesson_id: lesson.lesson_id, kind: "initial", language: "en" }));
    expect(service.saveAssessment).toHaveBeenCalledTimes(3);
    expect(service.saveAssessment).toHaveBeenLastCalledWith(expect.objectContaining({ answer: { skip: true }, section: "independent_writing" }));
    expect(service.submitAssessment).toHaveBeenCalledWith({ attempt_id: "assessment-1" });
  });

  it("runs the legacy final exam through server-issued questions, revision cursor, and result", async () => {
    const view = (section: "hanzi_translation" | "pinyin_hanzi" | "independent_writing", question_position: number, revision: number, status: "in_progress" | "submitted" = "in_progress", result: unknown = null) => ({
      attempt_id: "final-1", level: 1, status, revision, section, question_position,
      questions: { hanzi_translation: [{ word_id: "server-word", prompt: "你", options: ["you", "I"] }], pinyin_hanzi: [], independent_writing: [] }, answers: {}, result,
    });
    const service = {
      ...makeService(),
      startFinalExam: vi.fn(async () => ({ ok: true as const, value: view("hanzi_translation", 0, 1) })),
      getFinalExam: vi.fn(async () => ({ ok: true as const, value: view("hanzi_translation", 0, 1) })),
      saveFinalExamAnswer: vi.fn(async () => ({ ok: true as const, value: { ok: true, revision: 2, section: "hanzi_translation", question_position: 1 } })),
      submitFinalExam: vi.fn(async () => ({ ok: true as const, value: view("hanzi_translation", 1, 2, "submitted", { passed: true, overall: { server: true } }) })),
    };
    render(<LearningWorkspace service={service} initialLevel={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Final exam" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start final exam" }));
    fireEvent.click(await screen.findByRole("radio", { name: "you" }));
    fireEvent.click(screen.getByRole("button", { name: "Save answer" }));
    fireEvent.click(await screen.findByRole("button", { name: "Submit final exam" }));
    expect(await screen.findByText("Assessment passed.")).toBeVisible();
    expect(service.startFinalExam).toHaveBeenCalledWith({ level: 1, language: "en", idempotency_key: expect.any(String) });
    expect(service.saveFinalExamAnswer).toHaveBeenCalledWith(expect.objectContaining({ attempt_id: "final-1", expected_revision: 1, section: "hanzi_translation", word_id: "server-word", answer: 0 }));
    expect(service.submitFinalExam).toHaveBeenCalledWith({ attempt_id: "final-1" });
  });

  it("renders Worker certification requirements and certificate records from verified DTOs", async () => {
    const requirement = { completed: 2, total: 10, threshold_percent: 80, percent: 20, available: true, met: false };
    const service = {
      ...makeService(),
      getCourseCertificates: vi.fn(async () => ({ ok: true as const, value: { certificates: [{ verification_id: "verified-course-id", level: 1, issued_at: 123, status: "issued", award_type: "course", official_hsk_qualification: false }] } })),
      getSlmCertificates: vi.fn(async () => ({ ok: true as const, value: { certificates: [{ id: "verified-slm-id", certificate_number: "CH-123", level: 1, exam_id: "exam-456", recipient_name: "Learner", issued_at: 123 }] } })),
      getCertificationRequirements: vi.fn(async () => ({ ok: true as const, value: { level: 1, certification: { eligible: false, policy_version: "p1", requirements: { vocabulary_mastery: requirement, final_exam: { ...requirement, completed: 0 } }, evidence: { final_exam_format: "legacy_exam_not_eligible_for_new_award" } } } })),
      getCourseCertificate: vi.fn(async () => ({ ok: true as const, value: { certificate: { verification_id: "verified-course-id", level: 1, issued_at: 123, status: "issued", issued_to: "Learner", award_type: "course", official_hsk_qualification: false, verification_url: "https://soyint.org/certificates/verified-course-id" } } })),
      getSlmCertificate: vi.fn(async () => ({ ok: true as const, value: { certificate: { id: "verified-slm-id", level: 1, issued_at: 123, certificate_number: "CH-123", exam_id: "exam-456", recipient_name: "Learner" } } })),
      issueSlmCertificate: vi.fn(),
    };
    render(<LearningWorkspace service={service} initialLevel={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Certificates" }));
    expect(await screen.findAllByText("Certificates returned: 1")).toHaveLength(2);
    expect(screen.getByText("You do not meet the certification requirements yet.")).toBeVisible();
    expect(document.querySelector('[data-requirement="vocabulary_mastery"]')).toHaveTextContent("2 of 10 · threshold 80%");
    fireEvent.click(screen.getAllByRole("button", { name: "View details" })[0]);
    expect(await screen.findByText("Learner")).toBeVisible();
    expect(service.getCourseCertificate).toHaveBeenCalledWith({ verification_id: "verified-course-id", signal: expect.any(AbortSignal) });
    expect(service.issueSlmCertificate).not.toHaveBeenCalled();
  });

  it("keeps flashcard actions local and does not write progress or assessment results", async () => {
    const service = makeService();
    const saveProgress = vi.fn();
    const submitAssessment = vi.fn();
    render(<LearningWorkspace service={{ ...service, saveProgress, submitAssessment }} initialLevel={1} />);

    await screen.findByText("你");
    fireEvent.click(screen.getByRole("button", { name: "Flashcards" }));
    expect(screen.getByText("你")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Reveal meaning" }));
    expect(screen.getByText("you")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Load more vocabulary" }));
    await screen.findAllByText("Card 1 of 2");
    fireEvent.click(screen.getByRole("button", { name: "Next card" }));
    expect(await screen.findByText("好")).toBeVisible();
    expect(saveProgress).not.toHaveBeenCalled();
    expect(submitAssessment).not.toHaveBeenCalled();
  });

  it("loads progress in bounded pages without requesting the full history", async () => {
    const getProgress = vi.fn();
    const getProgressPage = vi.fn(async ({ cursor }: { cursor?: string }) => ({
      ok: true as const,
      value: cursor
        ? { progress: [{ level: 1, word_id: words[1].word_id, state: "LEARNING", revision: 1 }], next_cursor: null }
        : { progress: [{ level: 1, word_id: words[0].word_id, state: "LEARNING", revision: 1 }], next_cursor: words[0].word_id },
    }));
    render(<LearningWorkspace service={{ ...makeService(), getProgress, getProgressPage }} initialLevel={1} initialView="progress" />);
    expect(await screen.findByText(words[0].word_id)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Load more progress" }));
    expect(await screen.findByText(words[1].word_id)).toBeVisible();
    expect(getProgressPage).toHaveBeenLastCalledWith(expect.objectContaining({ level: 1, cursor: words[0].word_id }));
    expect(getProgress).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Load more progress" })).toBeNull();
  });

  it("loads progress and writes only the allowed learner state with its server revision", async () => {
    const service = makeService();
    let savedProgress = false;
    const getProgress = vi.fn(async () => ({ ok: true as const, value: { progress: [{
      level: 1, word_id: words[0].word_id, state: savedProgress ? "LEARNING" : "NOT_STARTED", revision: savedProgress ? 8 : 7,
    }] } }));
    const saveProgress = vi.fn(async () => {
      savedProgress = true;
      return { ok: true as const, value: { ok: true, revision: 8 } };
    });
    render(<StrictMode><LearningWorkspace service={{ ...service, getProgress, saveProgress }} initialLevel={1} /></StrictMode>);

    fireEvent.click(screen.getByRole("button", { name: "Progress" }));
    expect(await screen.findByText(words[0].word_id)).toBeVisible();
    expect(getProgress).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByRole("button", { name: "Mark as learning" }));
    expect(await screen.findByText("Progress saved.")).toBeVisible();
    expect(saveProgress).toHaveBeenCalledWith({ level: 1, word_id: words[0].word_id, state: "LEARNING", expected_revision: 7 });
    expect(await screen.findByText("LEARNING")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Mark as learning" })).toBeNull();
  });

  it("reports stale progress revisions without claiming the write succeeded", async () => {
    const service = makeService();
    const getProgress = vi.fn().mockResolvedValue({
      ok: true,
      value: { progress: [{ level: 1, word_id: words[0].word_id, state: "NOT_STARTED", revision: 2 }] },
    });
    const saveProgress = vi.fn().mockResolvedValue({ ok: false, error: { status: 409 } });
    render(<LearningWorkspace service={{ ...service, getProgress, saveProgress }} initialLevel={1} />);

    fireEvent.click(screen.getByRole("button", { name: "Progress" }));
    await screen.findByText(words[0].word_id);
    fireEvent.click(await screen.findByRole("button", { name: "Mark as learning" }));
    expect(await screen.findByText("Your progress changed elsewhere. Reload to see the latest version.")).toBeVisible();
    expect(screen.queryByText("Progress saved.")).toBeNull();
  });

  it.each([
    ["en", "Radicals", "Search radicals", "Examples are being reviewed and aren't available yet.", "Tajik meanings are being reviewed and will be added when ready."],
    ["ru", "Ключи", "Поиск ключей", "Примеры проходят проверку и пока недоступны.", "Значения на таджикском проверяются и появятся позже."],
    ["tg", "Радикалҳо", "Ҷустуҷӯи радикалҳо", "Намунаҳо санҷида мешаванд ва ҳоло дастрас нестанд.", "Маъноҳои тоҷикӣ санҷида мешаванд ва баъдтар илова мешаванд."],
  ])("renders the radical reference with complete localized controls in %s", async (language, title, searchLabel, reviewNote, tajikNote) => {
    await i18n.changeLanguage(language);
    render(<LearningWorkspace service={null} />);
    fireEvent.click(screen.getByRole("button", { name: title }));
    expect(screen.getByLabelText(searchLabel)).toBeVisible();
    expect(screen.getByText(/214/)).toBeVisible();
    expect(document.querySelectorAll("[data-radical-id]").length).toBeGreaterThan(0);
    expect(screen.getByText(reviewNote)).toBeVisible();
    expect(screen.queryByText("RAD-001")).toBeNull();
    expect(within(screen.getByRole("list", { name: title })).getAllByRole("button").every((button) => !button.getAttribute("aria-label")?.includes("RAD-"))).toBe(true);
    if (language === "tg") expect(screen.getByText(tajikNote)).toBeVisible();
    expect(screen.queryByRole("button", { name: /listening|аудирование|гӯш кардан/i })).toBeNull();
  });
});
