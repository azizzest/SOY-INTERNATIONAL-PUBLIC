export function localizedMeaning(word: Record<string, unknown>, locale: "en" | "ru" | "tg"): string | null;
export function wordsForLesson(catalog: { words?: readonly Record<string, unknown>[] }, scope: { level: number; lessonId: string }): readonly Record<string, unknown>[];
export const HSK_LEVELS: readonly number[];
export const PUBLIC_LESSON_CATALOG: Readonly<Record<string, unknown>>;
export interface PublishedLesson {
  readonly lesson_id: string;
  readonly curriculum_version: number;
  readonly title: Readonly<Record<"en" | "ru" | "tg", string>>;
  readonly word_ids: readonly string[];
}
export function lessonsForLevel(level: number): readonly PublishedLesson[];
export function localizedLessonTitle(lesson: PublishedLesson, locale: "en" | "ru" | "tg"): string | null;
