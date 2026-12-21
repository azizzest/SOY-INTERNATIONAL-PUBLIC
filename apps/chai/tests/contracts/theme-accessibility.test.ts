import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(`${process.cwd()}/src/styles/tokens.css`, "utf8");

type Tokens = Record<string, string>;

function declarations(block: string): Tokens {
  return Object.fromEntries([...block.matchAll(/--([\w-]+)\s*:\s*(#[\da-f]{6})\b/gi)].map((match) => [match[1], match[2]]));
}

function blockAfter(expression: RegExp): string {
  const match = expression.exec(css);
  if (!match?.[1]) throw new Error(`Theme token block not found: ${expression}`);
  return match[1];
}

function property(block: string, name: string): string | undefined {
  return new RegExp(`--${name}\\s*:\\s*([^;]+)`).exec(block)?.[1]?.trim();
}

const lightBlock = blockAfter(/:root\s*\{([^}]+)\}/);
const darkBlock = blockAfter(/:root\[data-theme="dark"\]\s*\{([^}]+)\}/);

function luminance(color: string): number {
  const channels = [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16) / 255);
  const linear = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function contrast(foreground: string, background: string): number {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((left, right) => right - left);
  return (lighter + 0.05) / (darker + 0.05);
}

const light = declarations(blockAfter(/:root\s*\{([^}]+)\}/));
const dark = declarations(blockAfter(/:root\[data-theme="dark"\]\s*\{([^}]+)\}/));
const systemDark = declarations(blockAfter(/@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\[data-theme="system"\]\s*\{([^}]+)\}/));

const textPairs = [
  ["color-ink", "color-canvas"],
  ["color-muted", "color-canvas"],
  ["color-muted", "color-surface-muted"],
  ["color-accent-text", "color-accent-soft"],
  ["color-accent-strong", "color-surface"],
  ["color-gold-text", "color-canvas"],
  ["color-gold-text", "color-surface"],
  ["color-danger", "color-canvas"],
  ["color-danger", "color-danger-soft"],
] as const;

describe("Concept A theme accessibility tokens", () => {
  it.each([["light", light], ["dark", dark]] as const)("keeps small text contrast at WCAG AA in %s mode", (_theme, tokens) => {
    for (const [foreground, background] of textPairs) {
      expect(tokens[foreground], `missing ${foreground}`).toMatch(/^#[\da-f]{6}$/i);
      expect(tokens[background], `missing ${background}`).toMatch(/^#[\da-f]{6}$/i);
      expect(contrast(tokens[foreground], tokens[background]), `${foreground} on ${background}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps system dark mode equivalent to the explicit dark theme", () => {
    for (const [name, value] of Object.entries(dark)) expect(systemDark[name]).toBe(value);
  });

  it("exposes feature-facing aliases backed by the semantic theme tokens", () => {
    for (const [alias, semantic] of Object.entries({
      "chai-canvas": "color-canvas",
      "chai-surface": "color-surface",
      "chai-surface-subtle": "color-surface-muted",
      "chai-text": "color-ink",
      "chai-text-muted-body": "color-muted",
      "chai-border": "color-line",
      "chai-primary": "color-accent",
      "chai-accent": "color-gold",
      "chai-primary-tint": "color-accent-soft",
      "chai-primary-action": "color-accent-strong",
      "chai-shadow-card": "shadow-raised",
    })) expect(property(lightBlock, alias)).toBe(`var(--${semantic})`);
    expect(property(lightBlock, "chai-text-muted")).toBe("#73766d");
    expect(property(darkBlock, "chai-text-muted")).toBe("#b6b4a9");
    expect(property(lightBlock, "chai-accent-action")).toBe("#916f40");
    expect(property(darkBlock, "chai-accent-action")).toBe("#d1a96b");
    expect(property(lightBlock, "chai-text-on-action")).toBe("#ffffff");
    expect(property(darkBlock, "chai-text-on-action")).toBe("#20231f");
    expect(property(lightBlock, "chai-font-hanzi")).toBe("var(--font-hanzi)");
    expect(property(lightBlock, "font-hanzi")).toContain("Noto Sans CJK SC");
    expect(property(lightBlock, "font-hanzi")).toContain("sans-serif");
    expect(property(lightBlock, "chai-radius-control")).toBe("var(--radius-sm)");
  });
});
