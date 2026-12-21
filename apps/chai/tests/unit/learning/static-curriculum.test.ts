import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createLearningApiV1 } from "../../../src/features/learning/api.mjs";
import { lessonsForLevel } from "../../../src/features/learning/curriculum.mjs";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("uses public packages for published lessons and keeps recovery server-owned", async () => {
  vi.stubEnv("VITE_PUBLIC_CURRICULUM_SNAPSHOT", "true");
  const data = JSON.parse(readFileSync("public/curriculum/v1/hsk-1.json", "utf8"));
  const fetcher = vi.fn(async () => Response.json(data));
  vi.stubGlobal("fetch", fetcher);
  const request = vi.fn(async () => ({ ok: true, value: { records: [] } }));
  const api = createLearningApiV1({ request } as never);
  const lesson = lessonsForLevel(1)[0];
  const result = await api.getLessonWords({ level: 1, lessonId: lesson.lesson_id });
  expect(result.ok && (result.value as { records: { word_id: string }[] }).records.map(row => row.word_id)).toEqual(lesson.word_ids);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
  await api.getLessonWords({ level: 1, lessonId: "recovery-private" });
  expect(request).toHaveBeenCalledOnce();
});
