import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../src/app/App";
import { createCoreServices } from "../../src/platform/services";
import type { LearningPort } from "../../contracts/core";

function renderAt(path: string, learning?: Partial<LearningPort>) {
  window.history.replaceState({}, "", path);
  const base = createCoreServices();
  const services = { ...base, learning: { ...base.learning, ...learning } } as typeof base;
  return render(<App services={services} />);
}

const curriculumModules = import.meta.glob("../../src/features/learning/curriculum.mjs", { eager: true });
const curriculumForTests = Object.values(curriculumModules)[0] as { lessonsForLevel?: (level: number) => readonly { lesson_id: string; word_ids: readonly string[]; title: Record<string, string> }[] } | undefined;
const learningWorkspaceModules = import.meta.glob("../../src/features/learning/LearningWorkspace.tsx", { eager: true });

describe("dashboard and HSK route contracts", () => {
  it("renders the authenticated Dashboard with an empty progress stat and quick access", async () => {
    const view = renderAt("/");
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeVisible();
    expect(await screen.findByRole("heading", { name: "Today" })).toBeVisible();
    expect(screen.getByText("0", { selector: ".study-dashboard-stats strong" })).toBeVisible();
    expect(within(screen.getByRole("navigation", { name: "Quick access" })).getByRole("link", { name: "Lessons" })).toBeVisible();
    expect(screen.getByText("Handwriting practice is unavailable.").closest("span")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("link", { name: "Explore universities" })).toHaveAttribute("href", "/universities");
    await userEvent.click(within(screen.getByRole("navigation", { name: "Quick access" })).getByRole("link", { name: "Lessons" }));
    expect(await screen.findByRole("heading", { name: "Choose your HSK level" })).toBeVisible();
    // The levels route is independent of the dashboard and exposes all published levels.
    for (const level of [1, 2, 3, 4]) expect(screen.getByRole("link", { name: `View HSK ${level} lessons` })).toBeVisible();
    view.unmount();
  });

  it("shows only the count of progress records returned by SOY", async () => {
    const progress = vi.fn(async () => ({ ok: true as const, value: { progress: [
      { level: 1, word_id: "WORD-000001", state: "LEARNING", revision: 1, updated_at: "2026-12-01T00:00:00Z" },
      { level: 1, word_id: "WORD-000002", state: "NOT_STARTED", revision: 0, updated_at: "2026-12-02T00:00:00Z" },
    ] } }));
    const getSession = vi.fn(async () => ({ ok: true as const, value: { sessions: [] } }));
    const view = renderAt("/", { getProgress: progress, getSession });
    expect(await screen.findByText("2", { selector: ".study-dashboard-stats strong" })).toBeVisible();
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ level: 1, signal: expect.any(AbortSignal) }));
    expect(getSession).toHaveBeenCalled();
    view.unmount();
  });

  it("uses the bounded progress summary on the dashboard", async () => {
    const getProgress = vi.fn();
    const getProgressSummary = vi.fn(async () => ({ ok: true as const, value: { count: 2199 } }));
    const view = renderAt("/", { getProgress, getProgressSummary });
    expect(await screen.findByText("2199", { selector: ".study-dashboard-stats strong" })).toBeVisible();
    expect(getProgressSummary).toHaveBeenCalledWith(expect.objectContaining({ level: 1 }));
    expect(getProgress).not.toHaveBeenCalled();
    view.unmount();
  });

  it("shows streak and review summaries only from their verified service responses", async () => {
    const base = createCoreServices();
    const request = vi.fn(async (_path: string, _options: unknown, responseDecoder: { decode: (input: unknown) => unknown }) => ({
      ok: true as const,
      value: responseDecoder.decode({ current: 5, longest: 8, timezone: "Asia/Shanghai", last_day: "2026-12-06" }),
    }));
    const services = {
      ...base,
      synthetic: false,
      api: { ...base.api, request } as unknown as typeof base.api,
      learning: {
        ...base.learning,
        async getRetention() { return { ok: true as const, value: { available: [
          { lesson_id: "catalogued-lesson-1", status: "scheduled", attempt_id: null },
          { lesson_id: "catalogued-lesson-2", status: "in_progress", attempt_id: "attempt-source-2" },
        ] } }; },
      },
    } as typeof base;
    window.history.replaceState({}, "", "/");
    render(<App services={services} />);

    expect(await screen.findByText("5", { selector: ".study-dashboard-stats strong" })).toBeVisible();
    expect(screen.getByText("2", { selector: ".study-dashboard-stats strong" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Review" })).toHaveAttribute("href", "/learn?level=1&view=review");
    expect(request).toHaveBeenCalledWith("/api/v1/me/streak", expect.objectContaining({ signal: expect.any(AbortSignal) }), expect.objectContaining({ decode: expect.any(Function) }));
  });

  it("keeps service failures actionable", async () => {
    const failed = renderAt("/", {
      getProgress: async () => ({ ok: false as const, error: { kind: "unavailable" as const } }),
      getSession: async () => ({ ok: true as const, value: { sessions: [] } }),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Your learning progress is unavailable.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your learning progress is unavailable.");
    failed.unmount();
  });

  it("provides dedicated HSK 1–4 routes and rejects an unsupported level", async () => {
    const view = renderAt("/learn/levels");
    expect(await screen.findByRole("heading", { name: "Choose your HSK level" })).toBeVisible();
    for (const level of [1, 2, 3, 4]) {
      expect(screen.getByRole("link", { name: `View HSK ${level} lessons` })).toBeVisible();
    }
    view.unmount();
    window.history.replaceState({}, "", "/learn/5");
    renderAt("/learn/5");
    expect(await screen.findByRole("heading", { name: "Choose your HSK level" })).toBeVisible();
    expect(window.location.pathname).toBe("/learn/levels");
  });

  it("localizes dashboard, level selection, and level lesson routes in EN, RU, and TJ", async () => {
    renderAt("/");
    const locale = screen.getByRole("combobox", { name: /Language|Язык|Забон/ });
    const copies = [
      { locale: "en", home: "Dashboard", dashboard: "Dashboard", choose: "Lessons", levels: "Choose your HSK level", link: "View HSK 1 lessons", lessons: "Lessons" },
      { locale: "ru", home: "Панель управления", dashboard: "Панель управления", choose: "Уроки", levels: "Выберите уровень HSK", link: "Посмотреть уроки HSK 1", lessons: "Уроки" },
      { locale: "tg", home: "Панели идоракунӣ", dashboard: "Панели идоракунӣ", choose: "Дарсҳо", levels: "Интихоби сатҳи HSK", link: "Дидани дарсҳои HSK 1", lessons: "Дарсҳо" },
    ];
    for (const copy of copies) {
      await userEvent.selectOptions(locale, copy.locale);
      expect(await screen.findByRole("heading", { name: copy.dashboard })).toBeVisible();
    await userEvent.click(within(screen.getByRole("navigation", { name: copy.locale === "en" ? "Quick access" : copy.locale === "ru" ? "Быстрый доступ" : "Дастрасии зуд" })).getByRole("link", { name: copy.choose }));
      expect(await screen.findByRole("heading", { name: copy.levels })).toBeVisible();
      await userEvent.click(screen.getByRole("link", { name: copy.link }));
      expect(await screen.findByRole("heading", { name: copy.lessons })).toBeVisible();
      await userEvent.click(screen.getByRole("link", { name: copy.home }));
    }
  });


  it("shows Lesson 0 as unavailable until its source content and Worker contract are published", async () => {
    renderAt("/learn/1/lessons/lesson-0");
    expect(await screen.findByRole("heading", { name: "Lesson 0" })).toBeVisible();
    expect(await screen.findByRole("status")).toHaveTextContent(/Lesson 0 has no published|Для урока 0 пока нет|Барои дарси 0 ҳоло/);
  });

  it.skipIf(!curriculumForTests?.lessonsForLevel || Object.keys(learningWorkspaceModules).length > 0)("opens a catalogued resumable lesson and saves its position with the Worker revision", async () => {
    await import("../../src/platform/locale").then(({ i18n }) => i18n.changeLanguage("en"));
    const lesson = curriculumForTests!.lessonsForLevel!(1)[0];
    expect(lesson).toBeDefined();
    const firstWord = lesson!.word_ids[0]!;
    const session = {
      id: "session-source-1", client_key: "source-client-key", level: 1, lesson_id: lesson!.lesson_id,
      current_word_id: firstWord, section: "hanzi_translation", question_position: 0, answers: [],
      status: "in_progress", revision: 2, updated_at: "2026-12-05T10:00:00Z",
    };
    const getSession = vi.fn(async () => ({ ok: true as const, value: { sessions: [session] } }));
    const getLessonWords = vi.fn(async () => ({ ok: true as const, value: { records: [
      { word_id: firstWord, hanzi: "真实", pinyin: "zhēnshí", meanings: { en: "real", ru: "настоящий", tg: "воқеӣ" } },
      { word_id: lesson!.word_ids[1]!, hanzi: "样本", pinyin: "yàngběn", meanings: { en: "sample", ru: "образец", tg: "намуна" } },
    ] } }));
    const saveSession = vi.fn(async () => ({ ok: true as const, value: { ok: true, revision: 3, updated_at: "2026-12-06T10:00:00Z" } }));
    const base = createCoreServices();
    const services = { ...base, synthetic: false, learning: { ...base.learning, getProgress: async () => ({ ok: true as const, value: { progress: [] } }), getSession, getLessonWords, saveSession } } as typeof base;
    window.history.replaceState({}, "", "/");
    render(<App services={services} />);
    const resumeHref = `/learn/1/lessons/${encodeURIComponent(lesson!.lesson_id)}`;
    const resume = await screen.findByRole("link", { name: /Дарси 001|Lesson 001/ });
    expect(resume).toHaveAttribute("href", resumeHref);
    await userEvent.click(resume);
    expect(await screen.findByText("真实")).toBeVisible();
    expect(document.querySelector("[data-resume-current=\"true\"]")).not.toBeNull();
    expect(getLessonWords).toHaveBeenCalledWith(expect.objectContaining({ level: 1, lessonId: lesson!.lesson_id, signal: expect.any(AbortSignal) }));
    await userEvent.click(screen.getAllByRole("button")[0]!);
    expect(saveSession).toHaveBeenCalledWith({
      client_key: "source-client-key", level: 1, lesson_id: lesson!.lesson_id, current_word_id: firstWord,
      question_position: 0, answers: [], expected_revision: 2,
    });
  });
});
