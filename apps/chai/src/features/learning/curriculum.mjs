import publicLessonCatalog from "./data/slm-lessons-public.json" with { type: "json" };

export const HSK_LEVELS = Object.freeze([1, 2, 3, 4]);
export const CURRICULUM_VERSION = 2;
export const LEARNER_LOCALES = Object.freeze(["en", "ru", "tg"]);
export const LESSON_ZERO_ID = "lesson-0";
export const PUBLIC_LESSON_CATALOG = publicLessonCatalog;

const asArray = (value) => (Array.isArray(value) ? value : []);

/**
 * Content is supplied by the authoritative curriculum source. This module
 * validates identity and publication boundaries without inventing or
 * transforming curriculum rows.
 */
export function validateCurriculum(catalog) {
  const levels = new Set(HSK_LEVELS);
  const words = asArray(catalog?.words);
  const lessons = asArray(catalog?.lessons);
  const wordIds = new Set();
  const lessonIds = new Set();

  for (const word of words) {
    if (typeof word.word_id !== "string" || word.word_id.length === 0) {
      throw new TypeError("Published words must retain canonical word_id values.");
    }
    if (wordIds.has(word.word_id)) {
      throw new TypeError(`Duplicate canonical word_id: ${word.word_id}`);
    }
    wordIds.add(word.word_id);
    if (!word.memberships || !Array.isArray(word.memberships)) {
      throw new TypeError(`Word ${word.word_id} is missing level memberships.`);
    }
    for (const membership of word.memberships) {
      if (!levels.has(membership.level)) {
        throw new RangeError("Only published HSK 1–4 memberships are supported.");
      }
      if (membership.curriculum_version !== CURRICULUM_VERSION) {
        throw new RangeError("Active memberships must identify curriculum v2.");
      }
      if (typeof membership.lesson_id !== "string" || !membership.lesson_id) {
        throw new TypeError("Memberships must preserve their lesson_id.");
      }
      if (membership.lesson_id === LESSON_ZERO_ID) {
        throw new RangeError("Lesson 0 cannot enter vocabulary learning or assessment.");
      }
    }
  }

  for (const lesson of lessons) {
    if (typeof lesson.lesson_id !== "string" || !lesson.lesson_id) {
      throw new TypeError("Lessons must preserve their versioned lesson_id.");
    }
    if (lessonIds.has(lesson.lesson_id)) {
      throw new TypeError(`Duplicate lesson_id: ${lesson.lesson_id}`);
    }
    lessonIds.add(lesson.lesson_id);
    if (!levels.has(lesson.level)) {
      throw new RangeError("Only published HSK 1–4 lessons are supported.");
    }
    if (lesson.curriculum_version !== CURRICULUM_VERSION) {
      throw new RangeError("Active lessons must identify curriculum v2.");
    }
    if (lesson.lesson_id === LESSON_ZERO_ID || lesson.is_lesson_zero === true) {
      throw new RangeError("Lesson 0 is not an active vocabulary lesson.");
    }
  }

  return catalog;
}

export function wordsForLesson(catalog, { level, lessonId }) {
  if (!HSK_LEVELS.includes(level)) return [];
  return asArray(catalog?.words).filter((word) =>
    asArray(word.memberships).some(
      (membership) =>
        membership.level === level && membership.lesson_id === lessonId,
    ),
  );
}

/** Return only the source-published active lessons for a supported HSK level. */
export function lessonsForLevel(level) {
  if (!HSK_LEVELS.includes(level) || publicLessonCatalog.schema_version !== CURRICULUM_VERSION
    || publicLessonCatalog.active_curriculum_version !== CURRICULUM_VERSION) return [];
  const levelRecord = asArray(publicLessonCatalog.levels).find((entry) => entry?.level === String(level));
  if (!levelRecord) return [];
  return asArray(levelRecord.lessons).filter((lesson) =>
    lesson?.curriculum_version === CURRICULUM_VERSION
    && lesson.archived !== true
    && lesson.lesson_id !== LESSON_ZERO_ID
    && typeof lesson.lesson_id === "string"
    && lesson.lesson_id.length > 0
    && Array.isArray(lesson.word_ids)
    && lesson.word_ids.length >= 9
    && lesson.word_ids.length <= 11
    && lesson.word_ids.every((wordId) => typeof wordId === "string" && wordId.length > 0)
    && LEARNER_LOCALES.every((locale) => typeof lesson.title?.[locale] === "string" && lesson.title[locale].length > 0),
  );
}

/** Use only the matching source-provided title; do not fall back across locales. */
export function localizedLessonTitle(lesson, locale) {
  if (!lesson || !LEARNER_LOCALES.includes(locale)) return null;
  return typeof lesson.title?.[locale] === "string" ? lesson.title[locale] : null;
}

export function localizedMeaning(word, locale) {
  if (!LEARNER_LOCALES.includes(locale)) {
    throw new RangeError(`Unsupported learner locale: ${locale}`);
  }
  const normalized = word?.meanings?.[locale];
  if (typeof normalized === "string" && normalized.trim()) return normalized;

  // SOY's canonical lesson-word DTO uses meaning_<locale> arrays. Preserve
  // the legacy approval preference and display every published gloss.
  const rows = word?.[`meaning_${locale}`];
  if (Array.isArray(rows)) {
    const approved = rows.filter((row) => row && typeof row === "object" && row.verification_status === "founder_approved");
    const selected = approved.length ? approved : rows;
    const values = selected.map((row) => {
      if (typeof row === "string") return row;
      return row && typeof row === "object" && typeof row.value === "string" ? row.value : null;
    }).filter((value) => typeof value === "string" && value.trim());
    if (values.length) return values[0];
  }
  return null;
}
