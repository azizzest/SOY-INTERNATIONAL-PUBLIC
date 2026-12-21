export function assertProductionBuild(
  command: string,
  _mode: string,
  env: Record<string, string | undefined>,
): void {
  if (command === "build" && env.VITE_CHAI_API_ENABLED !== "true") {
    throw new Error("VITE_CHAI_API_ENABLED must be exactly 'true' for production builds.");
  }
}

export function assertCurriculumBuild(catalog: unknown): void {
  const data = catalog as { schema_version?: number; active_curriculum_version?: number; levels?: { level?: string; lessons?: { word_ids?: unknown[] }[] }[] } | null;
  if (data?.schema_version !== 2 || data.active_curriculum_version !== 2
    || !Array.isArray(data.levels) || data.levels.length !== 4
    || [1, 2, 3, 4].some(level => {
      const entries = data.levels!.filter(entry => entry.level === String(level));
      return entries.length !== 1 || !Array.isArray(entries[0].lessons) || !entries[0].lessons.length
        || entries[0].lessons.some(lesson => !Array.isArray(lesson.word_ids) || !lesson.word_ids.length
          || lesson.word_ids.some(id => typeof id !== "string" || !id.length));
    })) {
    throw new Error("Production builds require the canonical HSK 1–4 curriculum.");
  }
}
