import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../src/app/App";
import { CORE_TRANSLATIONS, i18n } from "../../src/platform/locale";
import { createCoreServices } from "../../src/platform/services";
import { createApiClient } from "../../src/api-client/api-client";
import { SessionController } from "../../src/platform/session";

const learningWorkspaceModules = import.meta.glob("../../src/features/learning/LearningWorkspace.tsx", { eager: true });
const hasLearningWorkspace = Object.keys(learningWorkspaceModules).length > 0;
const learningBundles = import.meta.glob("../../src/features/learning/messages.ts", { eager: true, import: "learningMessages" });
const learningBundle = Object.values(learningBundles)[0] as Record<string, Record<string, unknown>> | undefined;
function featureCopy(locale: string, key: string): string {
  let value: unknown = learningBundle?.[locale];
  for (const part of key.split(".")) value = value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined;
  return typeof value === "string" ? value : key;
}

describe("CHAI integrated application shell", () => {
  it("opens Listening from the route query and keeps its graded-use notice accurate", async () => {
    await i18n.changeLanguage("en");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "unauthorized" }, { status: 401 })));
    window.history.replaceState({}, "", "/learn?level=1&view=listening");
    render(<App services={createCoreServices()} />);
    expect(await screen.findByRole("heading", { name: "Listening" })).toBeVisible();
    expect(screen.getByText(featureCopy("en", "listening.practiceNotice"))).toBeVisible();
    expect(screen.queryByText(featureCopy("en", "fourComponent.disabled"))).toBeNull();
    await i18n.changeLanguage("en");
  });

  it("renders an injected synthetic test record through the learning route", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "unauthorized" }, { status: 401 })));
    window.history.replaceState({}, "", "/");
    const previewServices = { ...createCoreServices(), learning: {
      async getCurriculumWords() { return { ok: true as const, value: { records: [{ word_id: "test-word-1", hanzi: "测", pinyin: "cè", meanings: { en: "test", ru: "тест", tg: "санҷиш" } }], next_cursor: null } }; },
    } } as ReturnType<typeof createCoreServices>;
    render(<App services={previewServices} />);
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeVisible();
    await userEvent.click(within(screen.getByRole("navigation", { name: "Primary navigation" })).getByRole("link", { name: "Lessons" }));
    expect(screen.queryByText(/review mode|synthetic preview/i)).toBeNull();
    expect(await screen.findByRole("list", { name: "Lesson vocabulary" })).toBeVisible();
    expect(await screen.findByText("测")).toBeVisible();
  });

  it("connects university and account routes while keeping email delivery disabled", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "unauthorized" }, { status: 401 })));
    window.history.replaceState({}, "", "/");
    render(<App services={createCoreServices()} />);
    await userEvent.click(screen.getByRole("link", { name: "Universities" }));
    expect(screen.queryByText("Synthetic preview data. Inquiry and favorite changes are not saved.")).toBeNull();
    expect(screen.queryByText(/review mode|synthetic preview/i)).toBeNull();
    await userEvent.click(screen.getByRole("link", { name: "Account" }));
    expect(await screen.findByRole("heading", { name: "Profile" })).toBeVisible();
  });

  it("switches locale in memory and persists the replaceable theme preference", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "unauthorized" }, { status: 401 })));
    window.history.replaceState({}, "", "/");
    render(<App services={createCoreServices()} />);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Language" }), "tg");
    expect(document.documentElement.lang).toBe("tg");
    expect(localStorage.getItem("chai.locale")).toBeNull();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Намуди зоҳирӣ" }), "dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("renders localized accessible names on every shell route in EN, RU, and TJ", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "unauthorized" }, { status: 401 })));
    window.history.replaceState({}, "", "/");
    render(<App services={createCoreServices()} />);
    const language = screen.getByRole("combobox", { name: /Language|Язык|Забон/ });
    const expected = [
      { locale: "en", nav: "Primary navigation", learn: "Lessons", account: "Account", universities: "Universities", skip: "Skip to content", learning: "Learning", level: "HSK level", vocab: "Lesson vocabulary", ownership: "Progress, review scheduling", empty: "No vocabulary is available for this level.", fourComponent: "Four-part exams remain unavailable until audio is separately verified for graded use; practice audio is not grading evidence.", listening: "Lesson Listening is ungraded practice. This audio is excluded from graded exams until pronunciation is verified for assessment." },
      { locale: "ru", nav: "Основная навигация", learn: "Уроки", account: "Аккаунт", universities: "Университеты", skip: "Перейти к содержимому", learning: "Обучение", level: "Уровень HSK", vocab: "Слова урока", ownership: "Прогресс, сроки повторения", empty: "Для этого уровня пока нет доступных слов.", fourComponent: "Четырёхчастные экзамены останутся закрыты, пока аудио не будет отдельно проверено для оценивания; учебная практика не является подтверждением для оценки.", listening: "Аудирование в уроках — это практика без оценки. Эти записи не используются в экзаменах, пока произношение не проверено для оценивания." },
      { locale: "tg", nav: "Паймоиши асосӣ", learn: "Дарсҳо", account: "Ҳисоб", universities: "Донишгоҳҳо", skip: "Ба муҳтавои асосӣ гузаред", learning: "Омӯзиш", level: "Сатҳи HSK", vocab: "Калимаҳои дарс", ownership: "Пешрафт, вақти такрор", empty: "Барои ин сатҳ ҳоло калима дастрас нест.", fourComponent: "Имтиҳонҳои чорқисмӣ то санҷиши алоҳидаи аудио барои баҳо баста мемонанд; аудиои машқӣ далели барои баҳо намешавад.", listening: "Гӯш кардани аудио дар дарсҳо машқи бе баҳо аст. То санҷидани талаффуз барои имтиҳон ин сабтҳо ба имтиҳон дохил намешаванд." },
    ];
    for (const copy of expected) {
      await userEvent.selectOptions(language, copy.locale);
      expect(await screen.findByRole("navigation", { name: copy.nav })).toBeVisible();
      expect(within(screen.getByRole("navigation", { name: copy.nav })).getByRole("link", { name: copy.learn })).toBeVisible();
      expect(screen.getByRole("link", { name: copy.account })).toBeVisible();
      expect(screen.getByRole("link", { name: copy.universities })).toBeVisible();
      expect(screen.getByRole("link", { name: copy.skip })).toBeVisible();
      expect(document.documentElement.lang).toBe(copy.locale);
      await userEvent.click(within(screen.getByRole("navigation", { name: copy.nav })).getByRole("link", { name: copy.learn }));
      expect(await screen.findByRole("heading", { name: copy.learning })).toBeVisible();
      expect(screen.getByRole("combobox", { name: hasLearningWorkspace ? featureCopy(copy.locale, "accessibility.levelSelect") : copy.level })).toBeVisible();
      expect(screen.getByText(hasLearningWorkspace ? featureCopy(copy.locale, "page.ownershipNotice") : new RegExp(copy.ownership))).toBeVisible();
      expect(await screen.findByText(hasLearningWorkspace ? featureCopy(copy.locale, "words.empty") : copy.empty)).toBeVisible();
      expect(screen.queryByRole("list", { name: copy.vocab })).toBeNull();
      expect(screen.queryByText(hasLearningWorkspace ? featureCopy(copy.locale, "fourComponent.disabled") : copy.fourComponent)).toBeNull();
      expect(screen.queryByText(hasLearningWorkspace ? featureCopy(copy.locale, "listening.practiceNotice") : copy.listening)).toBeNull();
      if (hasLearningWorkspace) {
        await userEvent.click(screen.getByRole("button", { name: featureCopy(copy.locale, "finalExam.label") }));
        expect(await screen.findByText(featureCopy(copy.locale, "fourComponent.disabled"))).toBeVisible();
        expect(screen.queryByText(featureCopy(copy.locale, "listening.practiceNotice"))).toBeNull();
        await userEvent.click(screen.getByRole("button", { name: featureCopy(copy.locale, "words.label") }));
      }
      await userEvent.click(screen.getByRole("link", { name: copy.account }));
      expect(await screen.findByRole("heading", { name: /Profile|Профиль|Профил/ })).toBeVisible();
    }
  });

  it("does not invent curriculum records in the synthetic preview service", async () => {
    const services = createCoreServices();
    expect(services.learning).not.toBeNull();
    const result = await services.learning!.getCurriculumWords({ level: 1, limit: 50 });
    expect(result).toEqual({ ok: true, value: { records: [], next_cursor: null } });
  });

  it("keeps synthetic preview and prototype notices out of learner-facing screens", async () => {
    await i18n.changeLanguage("en");
    window.history.replaceState({}, "", "/learn");
    render(<App services={createCoreServices()} />);
    expect(screen.queryByText(/review mode|synthetic preview/i)).toBeNull();
    expect(document.querySelector(".feature-page [data-preview]")).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("shows disabled API configuration as a neutral status without masking real failures", async () => {
    await i18n.changeLanguage("en");
    const api = createApiClient({
      origin: "https://chai.test",
      fetcher: vi.fn(async () => Response.json({ error: "CHAI_API_NOT_ENABLED" }, { status: 503 })),
      csrfTokens: { getSessionBoundToken: async () => null },
    });
    const services = { ...createCoreServices(), session: new SessionController(api), synthetic: false } as ReturnType<typeof createCoreServices>;
    window.history.replaceState({}, "", "/");
    render(<App services={services} />);
    expect(await screen.findByText(CORE_TRANSLATIONS.en["session.unavailable"] as string)).toHaveAttribute("role", "status");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: CORE_TRANSLATIONS.en["session.retry"] as string })).toBeNull();
  });

  it("localizes loading, empty, and service-error learning states in EN, RU, and TJ", async () => {
    const expected = [
      { locale: "en", loading: "Loading curriculum…", empty: "No vocabulary is available for this level.", error: "Learning data is unavailable until an approved SOY API adapter is configured." },
      { locale: "ru", loading: "Загружаем учебную программу…", empty: "Для этого уровня пока нет доступных слов.", error: "Данные обучения недоступны до настройки одобренного API-адаптера SOY." },
      { locale: "tg", loading: "Барномаи омӯзиш бор шуда истодааст…", empty: "Барои ин сатҳ ҳоло калима дастрас нест.", error: "То танзими мутобиқгари тасдиқшудаи API-и SOY маълумоти омӯзиш дастрас намешавад." },
    ];
    let finishRequest: ((value: { ok: true; value: { records: readonly unknown[]; next_cursor: null } }) => void) | undefined;
    const pendingWords = new Promise<{ ok: true; value: { records: readonly unknown[]; next_cursor: null } }>((resolve) => { finishRequest = resolve; });
    const pendingServices = { ...createCoreServices(), synthetic: false, learning: { getCurriculumWords: () => pendingWords } } as ReturnType<typeof createCoreServices>;
    window.history.replaceState({}, "", "/");
    const pendingRender = render(<App services={pendingServices} />);
    await userEvent.click(within(screen.getByRole("navigation", { name: "Primary navigation" })).getByRole("link", { name: /Lessons|Уроки|Дарсҳо/ }));
    const language = screen.getByRole("combobox", { name: /Language|Язык|Забон/ });
    for (const copy of expected) {
      await userEvent.selectOptions(language, copy.locale);
      expect(await screen.findByRole("status")).toHaveTextContent(hasLearningWorkspace ? featureCopy(copy.locale, "words.loading") : copy.loading);
    }
    finishRequest?.({ ok: true, value: { records: [], next_cursor: null } });
    for (const copy of [...expected].reverse()) {
      await userEvent.selectOptions(language, copy.locale);
      expect(await screen.findByText(copy.empty)).toBeVisible();
    }
    pendingRender.unmount();

    const failedServices = { ...createCoreServices(), synthetic: false, learning: { getCurriculumWords: async () => ({ ok: false as const, error: { kind: "unavailable" as const } }) } } as ReturnType<typeof createCoreServices>;
    window.history.replaceState({}, "", "/");
    render(<App services={failedServices} />);
    await userEvent.click(within(screen.getByRole("navigation", { name: "Primary navigation" })).getByRole("link", { name: /Lessons|Уроки|Дарсҳо/ }));
    const localeSelect = screen.getByRole("combobox", { name: /Language|Язык|Забон/ });
    for (const copy of expected) {
      await userEvent.selectOptions(localeSelect, copy.locale);
      expect(await screen.findByRole("alert")).toHaveTextContent(hasLearningWorkspace ? featureCopy(copy.locale, "common.unavailable") : copy.error);
    }
  });
});
