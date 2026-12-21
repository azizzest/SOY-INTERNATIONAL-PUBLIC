import i18n from "i18next";
import { initReactI18next } from "react-i18next";

export const LOCALES = ["en", "ru", "tg"] as const;
export type AppLocale = (typeof LOCALES)[number];
export type TranslationTree = { readonly [key: string]: string | TranslationTree };
export type LocaleBundle = Readonly<Record<AppLocale, TranslationTree>>;

export const CORE_TRANSLATIONS: LocaleBundle = {
  en: {
    "nav.home": "Dashboard", "nav.learn": "Lessons", "nav.account": "Account", "nav.universities": "Universities", "nav.universitiesShort": "Universities", "nav.primary": "Primary navigation", "nav.brandHome": "SOY INTERNATIONAL home", "nav.groupStudy": "Study", "brand.studyRoom": "Study Room", "brand.studyWithIntention": "Study with intention.",
    "locale.label": "Language", "theme.label": "Theme", "theme.system": "System", "theme.light": "Light", "theme.dark": "Dark",
    "a11y.skipToContent": "Skip to content", "common.loading": "Loading…",
    "home.description": "Language learning and university discovery by SOY INTERNATIONAL.", "home.startLearning": "Start learning", "home.previewNotice": "Local preview uses synthetic account and catalog responses.", "route.notFound": "Page not found",
    "session.loading": "Checking session…", "session.guest": "Not signed in", "session.signedIn": "Signed in",
    "session.problem": "Session check failed", "session.retry": "Retry", "session.unavailable": "Sign-in is unavailable until the SOY API is configured.",
    learning: { page: { title: "Learning", ownershipNotice: "Progress, review scheduling, handwriting checks, assessment scores, and certificates remain owned by the SOY Worker." }, levels: { label: "HSK level", option: "HSK {{level}}" }, words: { empty: "No vocabulary is available for this level." }, accessibility: { vocabularyList: "Lesson vocabulary" }, common: { synthetic: "Synthetic preview data. Nothing is saved to a learner account.", adapterUnavailable: "Learning data is unavailable until an approved SOY API adapter is configured.", loadingCurriculum: "Loading curriculum…" }, fourComponent: { disabled: "Four-part examinations are unavailable until separate assessment and audio approval." }, listening: { disabled: "Listening practice is unavailable until audio review and release approval are complete." } },
  },
  ru: {
    "nav.home": "Панель управления", "nav.learn": "Уроки", "nav.account": "Аккаунт", "nav.universities": "Университеты", "nav.universitiesShort": "ВУЗы", "nav.primary": "Основная навигация", "nav.brandHome": "Главная SOY INTERNATIONAL", "nav.groupStudy": "Учёба", "brand.studyRoom": "Учебное пространство", "brand.studyWithIntention": "Учитесь вдумчиво.",
    "locale.label": "Язык", "theme.label": "Тема", "theme.system": "Система", "theme.light": "Светлая", "theme.dark": "Тёмная",
    "a11y.skipToContent": "Перейти к содержимому", "common.loading": "Загрузка…",
    "home.description": "Изучение языков и поиск университетов от SOY INTERNATIONAL.", "home.startLearning": "Начать учиться", "home.previewNotice": "Локальный просмотр использует синтетические данные аккаунта и каталога.", "route.notFound": "Страница не найдена",
    "session.loading": "Проверяем сеанс…", "session.guest": "Не выполнен вход", "session.signedIn": "Вы вошли",
    "session.problem": "Не удалось проверить сеанс", "session.retry": "Повторить", "session.unavailable": "Вход будет доступен после настройки API SOY.",
    learning: { page: { title: "Обучение", ownershipNotice: "Прогресс, сроки повторения, проверку письма, результаты проверок и сертификаты определяет SOY Worker." }, levels: { label: "Уровень HSK", option: "HSK {{level}}" }, words: { empty: "Для этого уровня пока нет доступных слов." }, accessibility: { vocabularyList: "Слова урока" }, common: { synthetic: "Демонстрационные данные. Они не сохраняются в аккаунте ученика.", adapterUnavailable: "Данные обучения недоступны до настройки одобренного API-адаптера SOY.", loadingCurriculum: "Загружаем учебную программу…" }, fourComponent: { disabled: "Четырёхчастный экзамен недоступен до отдельного разрешения на проверку и аудио." }, listening: { disabled: "Аудирование будет недоступно до завершения проверки аудио и отдельного разрешения на выпуск." } },
  },
  tg: {
    "nav.home": "Панели идоракунӣ", "nav.learn": "Дарсҳо", "nav.account": "Ҳисоб", "nav.universities": "Донишгоҳҳо", "nav.universitiesShort": "Донишгоҳҳо", "nav.primary": "Паймоиши асосӣ", "nav.brandHome": "Саҳифаи асосии SOY INTERNATIONAL", "nav.groupStudy": "Омӯзиш", "brand.studyRoom": "Фазои омӯзиш", "brand.studyWithIntention": "Бо диққат омӯзед.",
    "locale.label": "Забон", "theme.label": "Намуди зоҳирӣ", "theme.system": "Авто", "theme.light": "Равшан", "theme.dark": "Торик",
    "a11y.skipToContent": "Ба муҳтавои асосӣ гузаред", "common.loading": "Бор шуда истодааст…",
    "home.description": "Омӯзиши забон ва ҷустуҷӯи донишгоҳҳо аз SOY INTERNATIONAL.", "home.startLearning": "Ба омӯзиш оғоз кунед", "home.previewNotice": "Пешнамоиши маҳаллӣ маълумоти сунъии ҳисоб ва феҳристро истифода мебарад.", "route.notFound": "Саҳифа ёфт нашуд",
    "session.loading": "Сеанс санҷида мешавад…", "session.guest": "Ворид нашудаед", "session.signedIn": "Ворид шудед",
    "session.problem": "Санҷидани сеанс муяссар нашуд", "session.retry": "Аз нав санҷидан", "session.unavailable": "Воридшавӣ пас аз танзими API-и SOY дастрас мешавад.",
    learning: { page: { title: "Омӯзиш", ownershipNotice: "Пешрафт, вақти такрор, санҷиши хатнависӣ, натиҷаи санҷишҳо ва шаҳодатномаҳоро Worker-и SOY муайян мекунад." }, levels: { label: "Сатҳи HSK", option: "HSK {{level}}" }, words: { empty: "Барои ин сатҳ ҳоло калима дастрас нест." }, accessibility: { vocabularyList: "Калимаҳои дарс" }, common: { synthetic: "Маълумоти намоишӣ аст. Он дар ҳисоби омӯзанда сабт намешавад.", adapterUnavailable: "То танзими мутобиқгари тасдиқшудаи API-и SOY маълумоти омӯзиш дастрас намешавад.", loadingCurriculum: "Барномаи омӯзиш бор шуда истодааст…" }, fourComponent: { disabled: "Имтиҳони чорқисмӣ то гирифтани иҷозати алоҳидаи санҷиш ва аудио дастрас намешавад." }, listening: { disabled: "Машқи гӯш кардан то анҷоми баррасии аудио ва иҷозати алоҳида дастрас намешавад." } },
  },
};

function leafPaths(tree: TranslationTree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? [path] : leafPaths(value, path);
  });
}

/** Return every locale/key pair absent from a feature namespace bundle. */
export function missingTranslationKeys(bundle: Partial<Record<AppLocale, TranslationTree>>): string[] {
  const allPaths = new Set(LOCALES.flatMap((locale) => leafPaths(bundle[locale] ?? {})));
  return LOCALES.flatMap((locale) => {
    const localePaths = new Set(leafPaths(bundle[locale] ?? {}));
    return [...allPaths].filter((path) => !localePaths.has(path)).map((path) => `${locale}:${path}`);
  });
}

/** Register a complete feature namespace; incomplete translations fail closed. */
export function registerLocaleNamespace(namespace: string, bundle: LocaleBundle): void {
  const missing = missingTranslationKeys(bundle);
  if (missing.length) throw new Error(`Incomplete ${namespace} translations: ${missing.join(", ")}`);
  for (const locale of LOCALES) i18n.addResourceBundle(locale, namespace, bundle[locale], true, true);
}

export function normalizeLocale(value: string | undefined): AppLocale | null {
  const base = value?.toLowerCase().split("-")[0];
  if (base === "tj") return "tg";
  return LOCALES.find((locale) => locale === base) ?? null;
}

export function browserLocale(): AppLocale {
  if (typeof navigator === "undefined") return "en";
  for (const language of navigator.languages) {
    const match = normalizeLocale(language);
    if (match) return match;
  }
  return normalizeLocale(navigator.language) ?? "en";
}

void i18n.use(initReactI18next).init({
  resources: Object.fromEntries(LOCALES.map((locale) => [locale, { translation: CORE_TRANSLATIONS[locale] }])),
  lng: browserLocale(),
  fallbackLng: false,
  supportedLngs: LOCALES,
  defaultNS: "translation",
  interpolation: { escapeValue: false },
  returnNull: false,
  returnEmptyString: false,
});

export { i18n };
