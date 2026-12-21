import { describe, expect, it } from "vitest";
import { assertProductionBuild, assertCurriculumBuild } from "../../tools/build-configuration";

const curriculum = () => ({
  schema_version: 2,
  active_curriculum_version: 2,
  levels: [1, 2, 3, 4].map(level => ({ level: String(level), lessons: [{ word_ids: ["synthetic-word"] }] })),
});

describe("production build configuration", () => {
  it("requires the API for builds in every mode", () => {
    expect(() => assertProductionBuild("serve", "development", {})).not.toThrow();
    expect(() => assertProductionBuild("build", "production", {})).toThrow();
    expect(() => assertProductionBuild("build", "staging", { VITE_CHAI_API_ENABLED: "false" })).toThrow();
    expect(() => assertProductionBuild("build", "production", { VITE_CHAI_API_ENABLED: "true" })).not.toThrow();
  });
  it("requires a complete canonical curriculum", () => {
    expect(() => assertCurriculumBuild(curriculum())).not.toThrow();
    const missing = curriculum();
    missing.levels.pop();
    expect(() => assertCurriculumBuild(missing)).toThrow();
    const empty = curriculum();
    empty.levels[0].lessons[0].word_ids = [];
    expect(() => assertCurriculumBuild(empty)).toThrow();
    expect(() => assertCurriculumBuild(null)).toThrow();
  });
});
