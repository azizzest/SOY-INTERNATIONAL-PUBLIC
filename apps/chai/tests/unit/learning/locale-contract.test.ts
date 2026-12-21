import { describe, expect, it } from "vitest";
import { i18n, missingTranslationKeys } from "../../../src/platform/locale";
import { learningMessages, LEARNING_MESSAGE_KEYS } from "../../../src/features/learning/messages";
import "../../../src/features/learning/register";

describe("registered learning locale namespace", () => {
  it("is complete in English, Russian, and Tajik with no missing translation keys", () => {
    expect(missingTranslationKeys(learningMessages)).toEqual([]);
    expect(i18n.options.fallbackLng).toBe(false);
    for (const locale of ["en", "ru", "tg"] as const) {
      for (const key of LEARNING_MESSAGE_KEYS) {
        expect(i18n.getResource(locale, "learning", key)).toEqual(expect.any(String));
      }
    }
  });

  it("uses SOY's `tg` locale and resolves learning labels without an English fallback", async () => {
    const englishTitle = i18n.getResource("en", "learning", "page.title");
    const tajikTitle = i18n.getResource("tg", "learning", "page.title");
    expect(tajikTitle).not.toBe(englishTitle);
    await i18n.changeLanguage("tg");
    expect(i18n.t("page.title", { ns: "learning" })).toBe(tajikTitle);
  });
});
