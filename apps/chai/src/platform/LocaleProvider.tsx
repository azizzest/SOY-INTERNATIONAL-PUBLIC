import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import type { Locale } from "../../contracts/core";
import { i18n, normalizeLocale, type AppLocale } from "./locale";
import { useSession } from "./SessionProvider";

interface LocaleContextValue { readonly locale: AppLocale; readonly setLocale: (locale: AppLocale) => Promise<boolean> }
const LocaleContext = createContext<LocaleContextValue | null>(null);

export function LocaleProvider({ children }: { children: ReactNode }) {
  const { services, state } = useSession();
  const [locale, setLocaleState] = useState<AppLocale>(() => normalizeLocale(i18n.resolvedLanguage ?? i18n.language) ?? "en");
  useEffect(() => {
    const languageChanged = (language: string) => setLocaleState(normalizeLocale(language) ?? "en");
    i18n.on("languageChanged", languageChanged);
    const accountLocale = state.user?.language as Locale | undefined;
    if (accountLocale) void i18n.changeLanguage(accountLocale);
    document.documentElement.lang = accountLocale ?? locale;
    return () => { i18n.off("languageChanged", languageChanged); };
  }, [locale, state.user?.language]);
  const value = useMemo<LocaleContextValue>(() => ({
    locale,
    async setLocale(next) {
      if (state.status === "authenticated") {
        const result = await services.session.updateProfile({ language: next });
        if (!result.ok) return false;
      }
      await i18n.changeLanguage(next);
      document.documentElement.lang = next;
      return true;
    },
  }), [locale, services, state.status]);
  return <LocaleContext.Provider value={value}><I18nextProvider i18n={i18n}>{children}</I18nextProvider></LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const value = useContext(LocaleContext);
  if (!value) throw new Error("useLocale must be used inside LocaleProvider");
  return value;
}
