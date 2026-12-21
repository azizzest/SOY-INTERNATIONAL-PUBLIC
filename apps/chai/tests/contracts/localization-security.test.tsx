import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../src/app/App";
import { SafeExternalLink, safeExternalHref } from "../../src/app/components";
import { createCoreServices } from "../../src/platform/services";
import { CORE_TRANSLATIONS, i18n, missingTranslationKeys, type LocaleBundle, type TranslationTree } from "../../src/platform/locale";

const featureLearningBundle = Object.values(import.meta.glob("../../src/features/learning/messages.ts", { eager: true, import: "learningMessages" }))[0] as LocaleBundle | undefined;

function messageAt(tree: TranslationTree, path: string): string {
  let value: unknown = tree;
  for (const part of path.split(".")) {
    if (!value || typeof value !== "object" || !(part in value)) throw new Error(`Missing locale message: ${path}`);
    value = (value as Record<string, unknown>)[part];
  }
  if (typeof value !== "string") throw new Error(`Locale message is not a string: ${path}`);
  return value;
}

describe("shared localization and browser-safety contracts", () => {
  it("has complete EN/RU/TJ shell bundles and detects missing feature keys", () => {
    expect(missingTranslationKeys(CORE_TRANSLATIONS)).toEqual([]);
    expect(missingTranslationKeys({
      en: { title: "Title", empty: "Empty" },
      ru: { title: "Заголовок" },
      tg: { title: "Сарлавҳа", empty: "Холӣ" },
    })).toEqual(["ru:empty"]);
  });

  it("renders hostile translation strings as inert text", async () => {
    const hostile = "<img src=x onerror=alert(1)>";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "unauthorized" }, { status: 401 })));
    i18n.addResource("en", "translation", "nav.learn", hostile);
    window.history.replaceState({}, "", "/");
    render(<App services={createCoreServices()} />);
    const hostileLabels = screen.getAllByText(hostile);
    expect(hostileLabels.length).toBeGreaterThan(0);
    expect(hostileLabels.every((element) => element.tagName === "SPAN")).toBe(true);
    expect(document.querySelectorAll("img[src='x']")).toHaveLength(0);
    expect(document.querySelectorAll("[onerror]")).toHaveLength(0);
    i18n.addResource("en", "translation", "nav.learn", CORE_TRANSLATIONS.en["nav.learn"] as string);
  });

  it.each(["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "file:///etc/passwd", "https://user:pass@example.org/"]) (
    "rejects unsafe external href %s", (href) => {
      expect(safeExternalHref(href)).toBeNull();
      render(<SafeExternalLink href={href}>Open</SafeExternalLink>);
      expect(screen.getByText("Open").closest("a")).toBeNull();
    },
  );

  it("allows explicit HTTP and HTTPS external links only", () => {
    expect(safeExternalHref("https://example.org/path")).toBe("https://example.org/path");
    expect(safeExternalHref("http://example.org/path")).toBe("http://example.org/path");
  });

  it("ships strict Cloudflare Pages browser headers without unsafe script exceptions", () => {
    const headers = readFileSync(`${process.cwd()}/public/_headers`, "utf8");
    expect(headers).toContain("Content-Security-Policy:");
    expect(headers).toContain("object-src 'none'");
    expect(headers).toContain("frame-ancestors 'none'");
    expect(headers).toContain("connect-src 'self'");
    expect(headers).not.toMatch(/unsafe-inline|unsafe-eval/);
  });

  it("requires every locale for a feature bundle at compile-time", () => {
    const complete: LocaleBundle = {
      en: { title: "Title" }, ru: { title: "Заголовок" }, tg: { title: "Сарлавҳа" },
    };
    expect(missingTranslationKeys(complete)).toEqual([]);
  });

  it("renders the registered Learning namespace and route states in EN, RU, and TJ", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "unauthorized" }, { status: 401 })));
    const locales = ["en", "ru", "tg"] as const;
    if (featureLearningBundle) {
      for (const locale of locales) {
        expect(i18n.hasResourceBundle(locale, "learning")).toBe(true);
        expect(i18n.getResourceBundle(locale, "learning")).toEqual(featureLearningBundle[locale]);
      }
    }
    const messages = (locale: typeof locales[number], key: string) => messageAt(
      featureLearningBundle?.[locale] ?? CORE_TRANSLATIONS[locale],
      featureLearningBundle ? key : `learning.${key}`,
    );
    const levelSelectMessage = featureLearningBundle ? "accessibility.levelSelect" : "levels.label";
    const loadingMessage = featureLearningBundle ? "words.loading" : "common.loadingCurriculum";
    const errorMessage = featureLearningBundle ? "common.unavailable" : "common.adapterUnavailable";
    const fixture = { word_id: "locale-test-word", hanzi: "测", pinyin: "cè", meanings: { en: "test", ru: "тест", tg: "санҷиш" } };
    const successServices = { ...createCoreServices(), learning: {
      async getCurriculumWords() { return { ok: true as const, value: { records: [fixture], next_cursor: null } }; },
    } } as ReturnType<typeof createCoreServices>;
    window.history.replaceState({}, "", "/learn");
    const user = userEvent.setup();
    const successView = render(<App services={successServices} />);
    const language = screen.getByRole("combobox", { name: /Language|Язык|Забон/ });
    const englishTitle = messages("en", "page.title");
    const russianTitle = messages("ru", "page.title");
    const tajikTitle = messages("tg", "page.title");
    expect(russianTitle).not.toBe(englishTitle);
    expect(tajikTitle).not.toBe(englishTitle);
    for (const locale of locales) {
      await user.selectOptions(language, locale);
      expect(await screen.findByRole("heading", { name: messages(locale, "page.title") })).toBeVisible();
      expect(screen.getByRole("combobox", { name: messages(locale, levelSelectMessage) })).toBeVisible();
      expect(await screen.findByRole("list", { name: messages(locale, "accessibility.vocabularyList") })).toBeVisible();
      expect(screen.getByText("测")).toBeVisible();
    }
    successView.unmount();

    const stateCases = locales.map((locale) => ({
      locale,
      loading: messages(locale, loadingMessage),
      empty: messages(locale, "words.empty"),
      error: messages(locale, errorMessage),
    }));
    let resolvePending: ((value: { ok: true; value: { records: readonly unknown[]; next_cursor: null } }) => void) | undefined;
    const pending = new Promise<{ ok: true; value: { records: readonly unknown[]; next_cursor: null } }>((resolve) => { resolvePending = resolve; });
    const loadingServices = { ...createCoreServices(), synthetic: false, learning: { getCurriculumWords: () => pending } } as ReturnType<typeof createCoreServices>;
    window.history.replaceState({}, "", "/learn");
    const loadingView = render(<App services={loadingServices} />);
    for (const item of stateCases) {
      await user.selectOptions(screen.getByRole("combobox", { name: /Language|Язык|Забон/ }), item.locale);
      expect(await screen.findByRole("status")).toHaveTextContent(messages(item.locale, loadingMessage));
      expect(screen.getByRole("status")).toHaveTextContent(item.loading);
    }
    resolvePending?.({ ok: true, value: { records: [], next_cursor: null } });
    for (const item of [...stateCases].reverse()) {
      await user.selectOptions(screen.getByRole("combobox", { name: /Language|Язык|Забон/ }), item.locale);
      expect(await screen.findByText(messages(item.locale, "words.empty"))).toBeVisible();
      expect(screen.getByText(item.empty)).toBeVisible();
    }
    loadingView.unmount();

    const errorServices = { ...createCoreServices(), synthetic: false, learning: {
      async getCurriculumWords() { return { ok: false as const, error: { kind: "unavailable" as const } }; },
    } } as ReturnType<typeof createCoreServices>;
    window.history.replaceState({}, "", "/learn");
    render(<App services={errorServices} />);
    for (const item of stateCases) {
      await user.selectOptions(screen.getByRole("combobox", { name: /Language|Язык|Забон/ }), item.locale);
      expect(await screen.findByRole("alert")).toHaveTextContent(messages(item.locale, errorMessage));
      expect(screen.getByRole("alert")).toHaveTextContent(item.error);
    }
  });
});
