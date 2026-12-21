import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useParams } from "react-router-dom";
import type { Locale, LearningPort, Result } from "../../contracts/core";
import soykiMark from "../features/account/assets/soyki-reading.svg";
import { registerLocaleNamespace, type LocaleBundle } from "../platform/locale";
import { useLocale } from "../platform/LocaleProvider";
import { useSession } from "../platform/SessionProvider";
import { StatePanel } from "./components";

const levels = [1, 2, 3, 4] as const;
type Level = (typeof levels)[number];
type JsonRecord = Record<string, unknown>;
type ProgressRow = { wordId: string };
type SessionRow = {
  id: string;
  clientKey: string;
  level: number;
  lessonId: string;
  currentWordId: string;
  updatedAt: string;
  status: "in_progress" | "completed";
  revision: number;
};
type PublishedLesson = { id: string; level: Level; title: string; wordIds: readonly string[] };

const studyMessages: LocaleBundle = {
  en: {
    dashboard: {
      eyebrow: "Your study room", title: "Dashboard", welcome: "Welcome, {{name}}.", continueTitle: "Continue learning",
      description: "Your learning record stays with SOY.", pathTitle: "Your learning path", todayTitle: "Today", progressStat: "Saved progress", progressUnit: "words", streakUnit: "days", reviewUnit: "lessons", unavailable: "Unavailable", loadingValue: "Loading…", quickAccessTitle: "Quick access", quickLessons: "Lessons", quickReview: "Review", quickHandwriting: "Handwriting", handwritingUnavailable: "Handwriting practice is unavailable.", quickUniversities: "Study abroad", exploreUniversities: "Explore universities", shortChoose: "Open",
      chooseLevel: "Choose an HSK level", openLevel: "Open HSK {{level}}", currentLevel: "Your level · HSK {{level}}",
      progressTitle: "Saved learning progress", progressCount: "{{count}} words have a saved progress record.", progressEmpty: "No saved learning progress yet.",
      loading: "Loading your learning progress…", error: "Your learning progress is unavailable.", retry: "Try again",
      streakTitle: "Study streak", streakDays: "{{count}} day streak", streakUnavailable: "Weekly activity is unavailable.",
      reviewTitle: "Ready to review", reviewCount: "{{count}} lessons are ready for review.", reviewEmpty: "No lessons are ready to review.", reviewUnavailable: "Review schedule is unavailable.", reviewAction: "Review due lessons",
      resumeTitle: "Continue a saved lesson", resumeAction: "Open {{lesson}}", resumeEmpty: "No lesson ready yet.",
      learn: "Open learning workspace", synthetic: "Preview only. These account and learning responses are synthetic and are not saved.", guestTitle: "Welcome to SOY INTERNATIONAL", guestDescription: "A calm place to study Chinese with SOY INTERNATIONAL.",
      signIn: "Sign in to see your learning record", levels: "HSK 1–4",
    },
    levels: {
      eyebrow: "Learning path", title: "Choose your HSK level", description: "Study the published HSK 1–4 curriculum at your pace.",
      current: "Your profile level", selected: "Current level", choose: "View HSK {{level}} lessons", levelLabel: "HSK {{level}}", lessonCount: "{{count}} published lessons",
      loading: "Loading published lessons…", unavailable: "The published lesson catalogue is unavailable.", back: "Back to dashboard", empty: "No published lessons are available for this level.",
    },
    lessons: {
      eyebrow: "HSK {{level}}", title: "Lessons", description: "Lesson IDs and titles come from the published curriculum catalogue.",
      open: "Open lesson {{title}}", words: "{{count}} published words", back: "All HSK levels", workspace: "Open learning workspace",
      unavailable: "This lesson is not in the published curriculum for HSK {{level}}.", loading: "Loading lesson words…", error: "Lesson words could not be loaded.",
      empty: "No words were returned for this lesson.", savePosition: "Save this place", saving: "Saving…", saved: "Your place was saved by SOY.",
      conflict: "This lesson changed in another session. Reload the lesson before saving again.", saveError: "SOY could not save this lesson position.",
      resume: "Resuming your saved lesson position.", synthetic: "Preview only. Lesson positions are not saved in preview mode.",
      position: "Saved lesson position", wordNumber: "Word {{number}} of {{total}}", noMeaning: "No {{locale}} meaning was returned.", zeroUnavailable: "Lesson 0 has no published learner content or Worker lesson contract yet.",
    },
  },
  ru: {
    dashboard: {
      eyebrow: "Ваше учебное пространство", title: "Панель управления", welcome: "Добро пожаловать, {{name}}.", continueTitle: "Продолжить обучение",
      description: "Записи об обучении хранятся в SOY.", pathTitle: "Ваш учебный путь", todayTitle: "Сегодня", progressStat: "Сохранённый прогресс", progressUnit: "слов", streakUnit: "дней", reviewUnit: "уроков", unavailable: "Недоступно", loadingValue: "Загрузка…", quickAccessTitle: "Быстрый доступ", quickLessons: "Уроки", quickReview: "Повторение", quickHandwriting: "Письмо от руки", handwritingUnavailable: "Практика письма пока недоступна.", quickUniversities: "Учёба за рубежом", exploreUniversities: "Каталог университетов", shortChoose: "Открыть",
      chooseLevel: "Выбрать уровень HSK", openLevel: "Открыть HSK {{level}}", currentLevel: "Ваш уровень · HSK {{level}}",
      progressTitle: "Сохранённый прогресс обучения", progressCount: "Для {{count}} слов сохранена запись о прогрессе.", progressEmpty: "Сохранённого прогресса пока нет.",
      loading: "Загружаем ваш прогресс…", error: "Данные обучения недоступны.", retry: "Повторить",
      streakTitle: "Серия занятий", streakDays: "Серия: {{count}} дн.", streakUnavailable: "Данные активности за неделю недоступны.",
      reviewTitle: "Пора повторить", reviewCount: "Готовы к повторению уроки: {{count}}.", reviewEmpty: "Сейчас нет уроков для повторения.", reviewUnavailable: "Расписание повторения недоступно.", reviewAction: "Повторить уроки",
      resumeTitle: "Продолжить сохранённый урок", resumeAction: "Открыть {{lesson}}", resumeEmpty: "Пока нет урока для продолжения.",
      learn: "Открыть учебное пространство", synthetic: "Только просмотр. Данные аккаунта и обучения демонстрационные и не сохраняются.", guestTitle: "Добро пожаловать в SOY INTERNATIONAL", guestDescription: "Спокойное место для изучения китайского языка с SOY INTERNATIONAL.",
      signIn: "Войдите, чтобы увидеть запись об обучении", levels: "HSK 1–4",
    },
    levels: {
      eyebrow: "Путь обучения", title: "Выберите уровень HSK", description: "Изучайте опубликованную программу HSK 1–4 в своём темпе.",
      current: "Уровень в профиле", selected: "Текущий уровень", choose: "Посмотреть уроки HSK {{level}}", levelLabel: "HSK {{level}}", lessonCount: "Опубликовано уроков: {{count}}",
      loading: "Загружаем опубликованные уроки…", unavailable: "Опубликованный каталог уроков недоступен.", back: "На главную", empty: "Для этого уровня нет опубликованных уроков.",
    },
    lessons: {
      eyebrow: "HSK {{level}}", title: "Уроки", description: "Идентификаторы и названия уроков берутся из опубликованного каталога программы.",
      open: "Открыть урок {{title}}", words: "Опубликованных слов: {{count}}", back: "Все уровни HSK", workspace: "Открыть учебное пространство",
      unavailable: "Этого урока нет в опубликованной программе HSK {{level}}.", loading: "Загружаем слова урока…", error: "Не удалось загрузить слова урока.",
      empty: "Для этого урока слова не возвращены.", savePosition: "Сохранить место", saving: "Сохраняем…", saved: "SOY сохранил ваше место.",
      conflict: "Данные урока изменились в другом сеансе. Обновите урок перед повторным сохранением.", saveError: "SOY не удалось сохранить место в уроке.",
      resume: "Продолжаем с сохранённого места.", synthetic: "Только просмотр. В режиме предпросмотра место в уроке не сохраняется.",
      position: "Сохранённое место в уроке", wordNumber: "Слово {{number}} из {{total}}", noMeaning: "Перевод на {{locale}} не предоставлен.", zeroUnavailable: "Для урока 0 пока нет опубликованного учебного материала и контракта Worker.",
    },
  },
  tg: {
    dashboard: {
      eyebrow: "Фазои омӯзиши шумо", title: "Панели идоракунӣ", welcome: "Хуш омадед, {{name}}.", continueTitle: "Идомаи омӯзиш",
      description: "Сабтҳои омӯзиш дар SOY нигоҳ дошта мешаванд.", pathTitle: "Роҳи омӯзиши шумо", todayTitle: "Имрӯз", progressStat: "Пешрафти сабтшуда", progressUnit: "калима", streakUnit: "рӯз", reviewUnit: "дарс", unavailable: "Дастрас нест", loadingValue: "Бор шуда истодааст…", quickAccessTitle: "Дастрасии зуд", quickLessons: "Дарсҳо", quickReview: "Такрор", quickHandwriting: "Хатнависӣ", handwritingUnavailable: "Машқи хатнависӣ ҳоло дастрас нест.", quickUniversities: "Таҳсил дар хориҷа", exploreUniversities: "Дидани донишгоҳҳо", shortChoose: "Кушодан",
      chooseLevel: "Интихоби сатҳи HSK", openLevel: "Кушодани HSK {{level}}", currentLevel: "Сатҳи шумо · HSK {{level}}",
      progressTitle: "Пешрафти сабтшудаи омӯзиш", progressCount: "Барои {{count}} калима сабти пешрафт мавҷуд аст.", progressEmpty: "Ҳоло пешрафти сабтшуда нест.",
      loading: "Пешрафти омӯзиши шумо бор шуда истодааст…", error: "Маълумоти омӯзиш дастрас нест.", retry: "Аз нав кӯшиш кардан",
      streakTitle: "Силсилаи омӯзиш", streakDays: "Силсила: {{count}} рӯз", streakUnavailable: "Маълумоти фаъолияти ҳафта дастрас нест.",
      reviewTitle: "Вақти такрор", reviewCount: "Барои такрор {{count}} дарс омода аст.", reviewEmpty: "Ҳоло дарси омода барои такрор нест.", reviewUnavailable: "Ҷадвали такрор дастрас нест.", reviewAction: "Такрори дарсҳои омода",
      resumeTitle: "Идомаи дарси сабтшуда", resumeAction: "Кушодани {{lesson}}", resumeEmpty: "Ҳоло барои идома дарсе нест.",
      learn: "Кушодани фазои омӯзиш", synthetic: "Танҳо пешнамоиш. Ҷавобҳои ҳисоб ва омӯзиш сунъӣ буда, сабт намешаванд.", guestTitle: "Ба SOY INTERNATIONAL хуш омадед", guestDescription: "Ҷои ором барои омӯзиши забони чинӣ бо SOY INTERNATIONAL.",
      signIn: "Барои дидани сабти омӯзиш ворид шавед", levels: "HSK 1–4",
    },
    levels: {
      eyebrow: "Роҳи омӯзиш", title: "Интихоби сатҳи HSK", description: "Барномаи нашршудаи HSK 1–4-ро бо суръати худ омӯзед.",
      current: "Сатҳи профили шумо", selected: "Сатҳи ҷорӣ", choose: "Дидани дарсҳои HSK {{level}}", levelLabel: "HSK {{level}}", lessonCount: "Дарсҳои нашршуда: {{count}}",
      loading: "Дарсҳои нашршуда бор мешаванд…", unavailable: "Феҳристи дарсҳои нашршуда дастрас нест.", back: "Ба саҳифаи асосӣ", empty: "Барои ин сатҳ дарси нашршуда мавҷуд нест.",
    },
    lessons: {
      eyebrow: "HSK {{level}}", title: "Дарсҳо", description: "ID ва унвонҳои дарс аз феҳристи нашршудаи барномаи таълимӣ гирифта мешаванд.",
      open: "Кушодани дарси {{title}}", words: "Калимаҳои нашршуда: {{count}}", back: "Ҳамаи сатҳҳои HSK", workspace: "Кушодани фазои омӯзиш",
      unavailable: "Ин дарс дар барномаи нашршудаи HSK {{level}} нест.", loading: "Калимаҳои дарс бор шуда истодаанд…", error: "Калимаҳои дарс бор нашуданд.",
      empty: "Барои ин дарс калима баргардонда нашуд.", savePosition: "Сабти ҷой", saving: "Сабт шуда истодааст…", saved: "SOY ҷойи шуморо сабт кард.",
      conflict: "Дарси шумо дар сеанси дигар тағйир ёфт. Пеш аз сабти дубора онро нав кунед.", saveError: "SOY ҷойи дарсро сабт карда натавонист.",
      resume: "Идома аз ҷойи сабтшуда.", synthetic: "Танҳо пешнамоиш. Дар режими пешнамоиш ҷойи дарс сабт намешавад.",
      position: "Ҷойи сабтшудаи дарс", wordNumber: "Калимаи {{number}} аз {{total}}", noMeaning: "Маънии {{locale}} баргардонда нашуд.", zeroUnavailable: "Барои дарси 0 ҳоло маводи нашршудаи омӯзишӣ ё шартномаи Worker мавҷуд нест.",
    },
  },
};

registerLocaleNamespace("studyRoutes", studyMessages);

const curriculumModules = import.meta.glob("../features/learning/curriculum.mjs", { eager: true });
const curriculum = Object.values(curriculumModules)[0] as {
  lessonsForLevel?: (level: number) => readonly unknown[];
  localizedLessonTitle?: (lesson: unknown, locale: Locale) => string | null;
} | undefined;
const lessonDataModules = import.meta.glob("../features/learning/data/slm-lessons-public.json", { eager: true });
const lessonData = (Object.values(lessonDataModules)[0] as { default?: unknown } | undefined)?.default;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseLevel(value: string | undefined): Level | null {
  if (value !== "1" && value !== "2" && value !== "3" && value !== "4") return null;
  return Number(value) as Level;
}

function publishedLessons(level: Level): readonly PublishedLesson[] | null {
  const supplied = curriculum?.lessonsForLevel?.(level);
  let records: readonly unknown[];
  if (supplied) records = supplied;
  else {
    if (!isRecord(lessonData) || lessonData.schema_version !== 2 || lessonData.active_curriculum_version !== 2 || !Array.isArray(lessonData.levels)) return null;
    const levelRow = lessonData.levels.find((row) => isRecord(row) && row.level === String(level));
    if (!isRecord(levelRow) || !Array.isArray(levelRow.lessons)) return null;
    records = levelRow.lessons.filter((row) => {
      if (!isRecord(row) || row.curriculum_version !== 2 || row.archived === true || row.lesson_id === "lesson-0"
        || !Array.isArray(row.word_ids) || row.word_ids.length < 9 || row.word_ids.length > 11
        || !row.word_ids.every((id) => typeof id === "string") || !isRecord(row.title)) return false;
      const title = row.title;
      return ["en", "ru", "tg"].every((locale) => typeof title[locale] === "string" && title[locale]);
    });
  }
  const output: PublishedLesson[] = [];
  for (const row of records) {
    if (!isRecord(row)) continue;
    const id = typeof row.lesson_id === "string" ? row.lesson_id : null;
    const wordIds = Array.isArray(row.word_ids) && row.word_ids.every((word) => typeof word === "string") ? row.word_ids as string[] : null;
    const titleRecord = isRecord(row.title) ? row.title : null;
    const title = curriculum?.localizedLessonTitle?.(row, "en") ?? (titleRecord?.en as string | undefined);
    if (!id || id === "lesson-0" || !wordIds || !title || row.curriculum_version !== 2) continue;
    output.push({ id, level, title, wordIds });
  }
  return output;
}

function readProgress(value: unknown): readonly ProgressRow[] | null {
  if (!isRecord(value) || !Array.isArray(value.progress)) return null;
  const rows: ProgressRow[] = [];
  for (const row of value.progress) {
    if (!isRecord(row) || typeof row.word_id !== "string" || typeof row.state !== "string" || !Number.isSafeInteger(row.revision)) return null;
    rows.push({ wordId: row.word_id });
  }
  return rows;
}

function readSessionRows(value: unknown): readonly SessionRow[] | null {
  if (!isRecord(value) || !Array.isArray(value.sessions)) return null;
  const rows: SessionRow[] = [];
  for (const row of value.sessions) {
    if (!isRecord(row) || typeof row.id !== "string" || typeof row.client_key !== "string" || typeof row.level !== "number" || !Number.isInteger(row.level)
      || typeof row.lesson_id !== "string" || typeof row.current_word_id !== "string"
      || typeof row.updated_at !== "string" || !Number.isFinite(Date.parse(row.updated_at))
      || !Number.isSafeInteger(row.revision) || (row.status !== "in_progress" && row.status !== "completed")) return null;
    rows.push({ id: row.id, clientKey: row.client_key, level: row.level, lessonId: row.lesson_id, currentWordId: row.current_word_id, updatedAt: row.updated_at, status: row.status, revision: row.revision as number });
  }
  return rows;
}

function readRetentionCount(value: unknown): number | null {
  if (!isRecord(value) || !Array.isArray(value.available)) return null;
  const valid = value.available.every((row) => isRecord(row) && typeof row.lesson_id === "string"
    && (row.status === "scheduled" || row.status === "in_progress")
    && (row.attempt_id === null || typeof row.attempt_id === "string"));
  return valid ? value.available.length : null;
}

type StreakSnapshot = { current: number };
function decodeStreak(input: unknown): StreakSnapshot {
  if (!isRecord(input) || !Number.isSafeInteger(input.current) || Number(input.current) < 0) throw new TypeError("Invalid streak response");
  return { current: Number(input.current) };
}

function isLevel(value: number): value is Level { return levels.some((level) => level === value); }

export function isPublishedLesson(level: number, lessonId: string): boolean {
  return isLevel(level) && Boolean(publishedLessons(level)?.some((lesson) => lesson.id === lessonId));
}

type DashboardData = { status: "loading" } | { status: "error" } | { status: "ready"; progressCount: number; resume: { level: Level; lesson: PublishedLesson } | null; reviewDue: number | null; streak: number | null };

export function DashboardRoute() {
  const { t } = useTranslation("studyRoutes");
  const { services, state } = useSession();
  const { locale } = useLocale();
  const [data, setData] = useState<DashboardData>({ status: "loading" });
  const currentLevel = parseLevel(state.user?.hsk_level);
  const [reload, setReload] = useState(0);
  const retry = useCallback(() => setReload((value) => value + 1), []);

  useEffect(() => {
    if (state.status !== "authenticated") return;
    let active = true;
    const controller = new AbortController();
    setData({ status: "loading" });
    const learning = services.learning as LearningPort | null;
    if (!learning || !currentLevel || typeof learning.getProgress !== "function" || typeof learning.getSession !== "function") {
      setData({ status: "error" });
      return () => { active = false; controller.abort(); };
    }
    const optionalRetention = typeof learning.getRetention === "function"
      ? learning.getRetention({ level: currentLevel, signal: controller.signal }).catch(() => null)
      : Promise.resolve(null);
    const optionalStreak = services.synthetic
      ? Promise.resolve(null)
      : services.api.request("/api/v1/me/streak", { signal: controller.signal }, { decode: decodeStreak }).catch(() => null);
    const hasSummary = typeof learning.getProgressSummary === "function";
    const progressRequest = hasSummary
      ? learning.getProgressSummary!({ level: currentLevel, signal: controller.signal })
      : learning.getProgress({ level: currentLevel, signal: controller.signal });
    void Promise.all([
      progressRequest,
      learning.getSession(undefined, controller.signal),
      optionalRetention,
      optionalStreak,
    ]).then(([progressResult, sessionResult, retentionResult, streakResult]) => {
      if (!active) return;
      if (!progressResult.ok || !sessionResult.ok) { setData({ status: "error" }); return; }
      const progress = hasSummary ? null : readProgress(progressResult.value);
      const count = hasSummary && isRecord(progressResult.value) && Number.isSafeInteger(progressResult.value.count)
        && Number(progressResult.value.count) >= 0 ? Number(progressResult.value.count) : progress?.length;
      const sessions = readSessionRows(sessionResult.value);
      if (count === undefined || !sessions) { setData({ status: "error" }); return; }
      let resumable: { level: Level; lesson: PublishedLesson; updatedAt: number } | null = null;
      for (const session of sessions) {
        if (session.status !== "in_progress" || !isLevel(session.level)) continue;
        const lesson = publishedLessons(session.level)?.find((candidate) => candidate.id === session.lessonId && candidate.wordIds.includes(session.currentWordId));
        const updatedAt = Date.parse(session.updatedAt);
        if (lesson && (!resumable || updatedAt > resumable.updatedAt)) resumable = { level: session.level, lesson, updatedAt };
      }
      const reviewDue = !services.synthetic && retentionResult?.ok ? readRetentionCount(retentionResult.value) : null;
      const streak = streakResult?.ok ? streakResult.value.current : null;
      setData({ status: "ready", progressCount: count, resume: resumable ? { level: resumable.level, lesson: resumable.lesson } : null, reviewDue, streak });
    }).catch(() => { if (active) setData({ status: "error" }); });
    return () => { active = false; controller.abort(); };
  }, [currentLevel, reload, services, state.status, state.user?.id]);

  if (state.status === "loading") return <section className="feature-page"><StatePanel state="loading">{t("dashboard.loading")}</StatePanel></section>;
  if (state.status === "error") return <section className="feature-page"><StatePanel state="error" role="alert">{t("dashboard.error")} <button type="button" onClick={() => void services.session.refresh()}>{t("dashboard.retry")}</button></StatePanel></section>;
  if (state.status !== "authenticated" || !state.user) return <section className="feature-page study-dashboard">
    <p className="chai-hero-card__eyebrow">{t("dashboard.eyebrow")}</p><h1>{t("dashboard.guestTitle")}</h1>
    <p>{t("dashboard.guestDescription")}</p><p>{t("dashboard.description")}</p>
    <Link className="chai-action" to="/learn/levels">{t("dashboard.chooseLevel")}</Link>
    <p><Link to="/login">{t("dashboard.signIn")}</Link></p>
  </section>;

  const name = state.user.display_name.trim() || state.user.email;
  const currentLevelLessons = currentLevel ? publishedLessons(currentLevel) : null;
  const hasDashboardData = data.status === "ready";
  const progressValue = hasDashboardData ? String(data.progressCount) : "—";
  const progressDetail = hasDashboardData ? t("dashboard.progressUnit") : data.status === "loading" ? t("dashboard.loadingValue") : t("dashboard.unavailable");
  const streakValue = hasDashboardData && data.streak !== null ? String(data.streak) : "—";
  const streakDetail = hasDashboardData && data.streak !== null ? t("dashboard.streakUnit") : data.status === "loading" ? t("dashboard.loadingValue") : t("dashboard.unavailable");
  const reviewValue = hasDashboardData && !services.synthetic && data.reviewDue !== null ? String(data.reviewDue) : "—";
  const reviewDetail = hasDashboardData && !services.synthetic && data.reviewDue !== null ? t("dashboard.reviewUnit") : data.status === "loading" ? t("dashboard.loadingValue") : t("dashboard.unavailable");
  return <section className="feature-page study-dashboard">
    {data.status === "error" ? <StatePanel state="error" role="alert">{t("dashboard.error")} <button type="button" onClick={retry}>{t("dashboard.retry")}</button></StatePanel> : null}
    <div className="study-dashboard-layout">
      <header className="study-dashboard-hero">
        <div>
          <p className="chai-hero-card__eyebrow">{t("dashboard.eyebrow")}</p>
          <h1>{t("dashboard.title")}</h1>
          <h2>{t("dashboard.continueTitle")}</h2>
          <p className="study-dashboard-welcome">{t("dashboard.welcome", { name })}</p>
          <p className="study-dashboard-description">{t("dashboard.description")}</p>
          {data.status === "ready" && data.resume
            ? <Link className="chai-action" to={`/learn/${data.resume.level}/lessons/${encodeURIComponent(data.resume.lesson.id)}`}>{t("dashboard.resumeAction", { lesson: localizedTitle(data.resume.lesson, locale) })}</Link>
            : data.status === "ready" ? <p>{t("dashboard.resumeEmpty")}</p> : null}
        </div>
        <img src={soykiMark} alt="" aria-hidden="true" />
      </header>
      <aside className="study-dashboard-path" aria-labelledby="dashboard-path-title">
        <h2 id="dashboard-path-title">{t("dashboard.pathTitle")}</h2>
        {currentLevel ? <><p>{t("dashboard.currentLevel", { level: currentLevel })}</p>
          {currentLevelLessons ? <p>{t("levels.lessonCount", { count: currentLevelLessons.length })}</p> : <p role="status">{t("levels.unavailable")}</p>}
          <Link className="chai-action" to={`/learn/${currentLevel}`}>{t("dashboard.openLevel", { level: currentLevel })}</Link></> : <p role="status">{t("levels.unavailable")}</p>}
      </aside>
      <section className="study-dashboard-today" aria-labelledby="dashboard-today-title">
        <h2 id="dashboard-today-title">{t("dashboard.todayTitle")}</h2>
        <div className="study-dashboard-stats">
          <article><h3>{t("dashboard.progressStat")}</h3><strong>{progressValue}</strong><p>{progressDetail}</p></article>
          <article><h3>{t("dashboard.streakTitle")}</h3><strong>{streakValue}</strong><p>{streakDetail}</p></article>
          <article><h3>{t("dashboard.reviewTitle")}</h3><strong>{reviewValue}</strong><p>{reviewDetail}</p></article>
        </div>
      </section>
      <nav className="study-dashboard-quick" aria-labelledby="dashboard-quick-title">
        <h2 id="dashboard-quick-title">{t("dashboard.quickAccessTitle")}</h2>
        <ul>
          <li><Link to="/learn/levels">{t("dashboard.quickLessons")}</Link></li>
          <li>{hasDashboardData && !services.synthetic && data.reviewDue !== null
            ? <Link to={`/learn?level=${currentLevel ?? 1}&view=review`}>{t("dashboard.quickReview")}</Link>
            : <span aria-disabled="true">{t("dashboard.quickReview")} <small>{t("dashboard.unavailable")}</small></span>}</li>
          <li><span aria-disabled="true">{t("dashboard.quickHandwriting")} <small className="sr-only">{t("dashboard.handwritingUnavailable")}</small></span></li>
        </ul>
      </nav>
      <section className="study-dashboard-abroad" aria-labelledby="dashboard-abroad-title">
        <h2 id="dashboard-abroad-title">{t("dashboard.quickUniversities")}</h2>
        <Link to="/universities">{t("dashboard.exploreUniversities")}</Link>
      </section>
    </div>
  </section>;
}

export function HskLevelsRoute() {
  const { t } = useTranslation("studyRoutes");
  const { state } = useSession();
  const currentLevel = parseLevel(state.user?.hsk_level);
  return <section className="feature-page study-levels">
    <header className="study-page-heading">
      <p className="chai-hero-card__eyebrow">{t("levels.eyebrow")}</p>
      <h1>{t("levels.title")}</h1>
      <p>{t("levels.description")}</p>
      {currentLevel ? <p>{t("levels.current")} · HSK {currentLevel}</p> : null}
    </header>
    <div className="study-level-grid">
      {levels.map((level) => {
        const lessons = publishedLessons(level);
        return <article className="study-route-panel study-level-card" key={level}>
          <h2>{t("levels.levelLabel", { level })}</h2>
          <div className="study-level-card__meta">
            {currentLevel === level ? <p>{t("levels.selected")}</p> : null}
            {lessons ? <p>{t("levels.lessonCount", { count: lessons.length })}</p> : <p role="status">{t("levels.unavailable")}</p>}
          </div>
          <Link className="chai-action" to={`/learn/${level}`} aria-label={t("levels.choose", { level })}>
            <span className="study-level-card__action-full">{t("levels.choose", { level })}</span>
            <span className="study-level-card__action-compact">{t("dashboard.shortChoose")}</span>
          </Link>
        </article>;
      })}
    </div>
    <Link to="/">{t("levels.back")}</Link>
  </section>;
}

export function HskLevelRoute() {
  const { level: levelParam } = useParams();
  const level = parseLevel(levelParam);
  if (!level) return <Navigate to="/learn/levels" replace />;
  const { t } = useTranslation("studyRoutes");
  const { locale } = useLocale();
  const lessons = publishedLessons(level);
  return <section className="feature-page study-lessons">
    <p className="chai-hero-card__eyebrow">{t("lessons.eyebrow", { level })}</p><h1>{t("lessons.title")}</h1><p>{t("lessons.description")}</p>
    {!lessons ? <StatePanel state="error" role="alert">{t("levels.unavailable")}</StatePanel> : null}
    {lessons?.length === 0 ? <StatePanel state="empty">{t("levels.empty")}</StatePanel> : null}
    {lessons?.length ? <ol className="study-lesson-list">{lessons.map((lesson) => {
      const title = localizedTitle(lesson, locale);
      return <li key={lesson.id} className="study-route-panel">
        <h2>{title}</h2><p>{t("lessons.words", { count: lesson.wordIds.length })}</p>
        <Link to={`/learn/${level}/lessons/${encodeURIComponent(lesson.id)}`} aria-label={t("lessons.open", { title })}>{t("lessons.open", { title })}</Link>
      </li>;
    })}</ol> : null}
    <Link to="/learn/levels">{t("lessons.back")}</Link>
    <Link to="/learn">{t("lessons.workspace")}</Link>
  </section>;
}

function localizedTitle(lesson: PublishedLesson, locale: Locale): string {
  const raw = (curriculum?.lessonsForLevel?.(lesson.level) ?? []).find((candidate) => isRecord(candidate) && candidate.lesson_id === lesson.id);
  const fromCurriculum = curriculum?.localizedLessonTitle?.(raw, locale);
  if (fromCurriculum) return fromCurriculum;
  if (!isRecord(lessonData) || !Array.isArray(lessonData.levels)) return lesson.title;
  const levelRecord = lessonData.levels.find((row) => isRecord(row) && row.level === String(lesson.level));
  if (!isRecord(levelRecord) || !Array.isArray(levelRecord.lessons)) return lesson.title;
  const sourceLesson = levelRecord.lessons.find((row) => isRecord(row) && row.lesson_id === lesson.id);
  return isRecord(sourceLesson) && isRecord(sourceLesson.title) && typeof sourceLesson.title[locale] === "string" ? sourceLesson.title[locale] : lesson.title;
}

export function LessonZeroUnavailableRoute() {
  const { level: levelParam } = useParams();
  const level = parseLevel(levelParam);
  const { t } = useTranslation("studyRoutes");
  if (!level) return <Navigate to="/learn/levels" replace />;
  return <section className="feature-page study-lesson">
    <p className="chai-hero-card__eyebrow">{t("lessons.eyebrow", { level })}</p>
    <h1>Lesson 0</h1>
    <StatePanel state="empty">{t("lessons.zeroUnavailable")}</StatePanel>
    <Link to={`/learn/${level}`}>{t("lessons.back")}</Link>
  </section>;
}

export function StudyLessonRoute() {
  const { level: levelParam, lessonId } = useParams();
  const level = parseLevel(levelParam);
  if (!level || !lessonId) return <Navigate to="/learn/levels" replace />;
  const published = publishedLessons(level)?.find((lesson) => lesson.id === lessonId);
  if (!published) return <Navigate to={`/learn/${level}`} replace />;
  const { t } = useTranslation("studyRoutes");
  const { services, state } = useSession();
  const { locale } = useLocale();
  const [wordsState, setWordsState] = useState<{ status: "loading" } | { status: "error" } | { status: "ready"; words: readonly JsonRecord[] }>({ status: "loading" });
  const [resumeWordId, setResumeWordId] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setWordsState({ status: "loading" });
    const service = services.learning as LearningPort | null;
    if (state.status !== "authenticated" || !service || typeof service.getLessonWords !== "function") {
      setWordsState({ status: "error" });
      return () => { active = false; controller.abort(); };
    }
    void Promise.all([
      service.getLessonWords({ level, lessonId: published.id, signal: controller.signal }),
      service.getSession(undefined, controller.signal),
    ]).then(([result, sessionResult]) => {
      if (!active) return;
      if (!result.ok || !isRecord(result.value) || !Array.isArray(result.value.records)
        || result.value.records.some((word) => !isRecord(word) || typeof word.word_id !== "string")) {
        setWordsState({ status: "error" });
        return;
      }
      const records = result.value.records as readonly JsonRecord[];
      const sessions = sessionResult.ok ? readSessionRows(sessionResult.value) : null;
      const resume = sessions?.filter((row) => row.status === "in_progress" && row.level === level && row.lessonId === published.id)
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
      setResumeWordId(resume && records.some((word) => word.word_id === resume.currentWordId) ? resume.currentWordId : null);
      setWordsState({ status: "ready", words: records });
    }).catch(() => { if (active) setWordsState({ status: "error" }); });
    return () => { active = false; controller.abort(); };
  }, [level, published.id, services.learning, state.status]);

  const [savingWordId, setSavingWordId] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<"saved" | "conflict" | "error" | null>(null);
  const savePosition = useCallback(async (index: number, wordId: string) => {
    const service = services.learning as LearningPort | null;
    if (!service || services.synthetic || state.status !== "authenticated" || typeof service.saveSession !== "function") return;
    setSavingWordId(wordId); setSaveMessage(null);
    try {
      const sessionsResult = await service.getSession(undefined);
      if (!sessionsResult.ok) { setSaveMessage("error"); return; }
      const sessionRows = readSessionRows(sessionsResult.value);
      if (!sessionRows) { setSaveMessage("error"); return; }
      const existing = sessionRows.filter((row) => row.status === "in_progress" && row.level === level && row.lessonId === published.id)
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
      const clientKey = existing?.clientKey ?? `chai-${level}-${published.id}`;
      const result: Result<import("../../contracts/core").JsonValue> = await service.saveSession({
        client_key: clientKey,
        level,
        lesson_id: published.id,
        current_word_id: wordId,
        question_position: index,
        answers: [],
        expected_revision: existing?.revision ?? 0,
      });
      if (!result.ok) { setSaveMessage(result.error.status === 409 ? "conflict" : "error"); return; }
      setSaveMessage("saved");
    } catch { setSaveMessage("error"); }
    finally { setSavingWordId(null); }
  }, [level, published.id, services.learning, services.synthetic, state.status]);

  const localeName = locale === "ru" ? "русский" : locale === "tg" ? "тоҷикӣ" : "English";
  return <section className="feature-page study-lesson">
    <p className="chai-hero-card__eyebrow">{t("lessons.eyebrow", { level })}</p><h1>{localizedTitle(published, locale)}</h1>
    <p>{t("lessons.description")}</p>
    {state.status !== "authenticated" ? <StatePanel state="error" role="alert">{t("dashboard.signIn")}</StatePanel> : null}
    {wordsState.status === "loading" ? <StatePanel state="loading">{t("lessons.loading")}</StatePanel> : null}
    {wordsState.status === "error" ? <StatePanel state="error" role="alert">{t("lessons.error")}</StatePanel> : null}
    {wordsState.status === "ready" && wordsState.words.length === 0 ? <StatePanel state="empty">{t("lessons.empty")}</StatePanel> : null}
    {wordsState.status === "ready" && wordsState.words.length > 0 ? <ol className="study-word-list">{wordsState.words.map((word, index) => {
      const wordId = word.word_id as string;
      const meanings = isRecord(word.meanings) ? word.meanings : {};
      const hanzi = typeof word.hanzi === "string" ? word.hanzi : wordId;
      const pinyin = typeof word.pinyin === "string" ? word.pinyin : "";
      const meaning = typeof meanings[locale] === "string" ? meanings[locale] as string : t("lessons.noMeaning", { locale: localeName });
      return <li key={wordId} className="study-route-panel" data-resume-current={resumeWordId === wordId ? "true" : undefined}>
        {resumeWordId === wordId ? <p role="status">{t("lessons.resume")}</p> : null}
        <p>{t("lessons.wordNumber", { number: index + 1, total: wordsState.words.length })}</p>
        <h2 lang="zh-Hans">{hanzi}</h2>{pinyin ? <p>{pinyin}</p> : null}<p>{meaning}</p>
        {!services.synthetic && state.status === "authenticated" ? <button type="button" disabled={savingWordId !== null} onClick={() => void savePosition(index, wordId)}>{savingWordId === wordId ? t("lessons.saving") : t("lessons.savePosition")}</button> : null}
      </li>;
    })}</ol> : null}
    {saveMessage === "saved" ? <p role="status">{t("lessons.saved")}</p> : null}
    {saveMessage === "conflict" ? <p role="alert">{t("lessons.conflict")}</p> : null}
    {saveMessage === "error" ? <p role="alert">{t("lessons.saveError")}</p> : null}
    <Link to={`/learn/${level}`}>{t("lessons.back")}</Link>
  </section>;
}
