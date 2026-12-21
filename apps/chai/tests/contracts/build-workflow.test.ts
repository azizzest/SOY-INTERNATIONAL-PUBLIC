import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(resolve(process.cwd(), "../../.github/workflows/core-security.yml"), "utf8");

describe("core build workflow", () => {
  it("builds the artifact checked by CI with the production API adapter enabled", () => {
    const lines = workflow.split(/\r?\n/);
    const start = lines.findIndex((line) => /^\s+- name: Build\s*$/.test(line));
    expect(start).toBeGreaterThanOrEqual(0);
    const nextStep = lines.findIndex((line, index) => index > start && /^\s+- name:/.test(line));
    const buildStep = lines.slice(start, nextStep < 0 ? undefined : nextStep).join("\n");

    expect(buildStep).toContain('VITE_CHAI_API_ENABLED: "true"');
    expect(buildStep).toContain("run: npm run build");
  });
});
