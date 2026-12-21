import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { universityMessages, universitySyntheticPreview } from "../../../src/features/universities/messages.ts";

const forbiddenReviewCopy = /synthetic preview data|inquiry and favorite changes are not saved/i;

function flatten(value) {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(flatten);
  if (value && typeof value === "object") return Object.values(value).flatMap(flatten);
  return [];
}

for (const locale of ["en", "ru", "tg"]) {
  test(`learner-facing university header in ${locale} keeps the localized title without review copy or eyebrow`, async () => {
    const messages = universityMessages(locale);
    assert.equal(flatten(messages).some((text) => forbiddenReviewCopy.test(text)), false);
    const component = await readFile(new URL("../../../src/features/universities/UniversityCatalog.tsx", import.meta.url), "utf8");
    assert.equal(forbiddenReviewCopy.test(component), false);
    assert.match(component, /<h1>\{t\.title\}<\/h1>/);
    assert.doesNotMatch(component, /university-eyebrow|t\.eyebrow/);
    assert.ok(messages.title.trim().length > 0);
    assert.notEqual(messages.title, messages.title.toLocaleUpperCase());
  });
}

test("Russian H1 remains the functional localized university title", () => {
  assert.equal(universityMessages("ru").title, "Университеты");
});

test("synthetic catalogue previews are explicitly labeled in every supported locale", async () => {
  assert.match(universitySyntheticPreview("en"), /Synthetic preview only/);
  assert.match(universitySyntheticPreview("ru"), /Демонстрационные данные/);
  assert.match(universitySyntheticPreview("tg"), /Намунаи сунъӣ/);
  const component = await readFile(new URL("../../../src/features/universities/UniversityCatalog.tsx", import.meta.url), "utf8");
  const route = await readFile(new URL("../../../src/app/FeatureRoutes.tsx", import.meta.url), "utf8");
  assert.match(component, /synthetic && <p className="university-synthetic-notice"/);
  assert.match(route, /UniversityCatalog api=\{services\.universityApi\} locale=\{locale\} synthetic=\{services\.synthetic\}/);
});

test("program location is styled as readable secondary text without uppercase tracking", async () => {
  const css = await readFile(new URL("../../../src/features/universities/university-catalog.css", import.meta.url), "utf8");
  const rule = css.match(/\.university-program-location\s*\{([^}]+)\}/)?.[1] ?? "";
  assert.match(rule, /font:\s*\.875rem\/1\.4\s+var\(--univ-sans\)/);
  assert.match(rule, /color:\s*var\(--univ-muted\)/);
  assert.doesNotMatch(rule, /text-transform:\s*uppercase|letter-spacing:\s*\.08em/);
});

test("mobile compare count uses a compact visible label and keeps the full accessible name", async () => {
  const component = await readFile(new URL("../../../src/features/universities/UniversityCatalog.tsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../../../src/features/universities/university-catalog.css", import.meta.url), "utf8");
  assert.match(component, /aria-label=\{`\$\{t\.compareSelected\} \(\$\{comparison\.length\}\)`\}/);
  assert.match(component, /className="university-compare-full-label">\{t\.compareSelected\}/);
  assert.match(component, /className="university-compare-short-label">\{t\.compare\}/);
  assert.match(css, /\.university-compare-selected\s*\{\s*white-space:\s*nowrap/);
  assert.match(css, /\.university-compare-short-label\s*\{\s*display:\s*inline/);
  assert.match(css, /\.university-results-heading\s*>\s*span\s*\{/);
  assert.doesNotMatch(css, /\.university-results-heading\s+span\s*\{/);
});

test("comparison grid fits its selected count and uses V2 secondary type for labels", async () => {
  const component = await readFile(new URL("../../../src/features/universities/UniversityCatalog.tsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../../../src/features/universities/university-catalog.css", import.meta.url), "utf8");
  assert.match(component, /className=\{`university-compare-grid university-compare-grid-count-\$\{comparison\.length\}`\}/);
  assert.match(css, /\.university-compare-grid-count-1\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /\.university-compare-grid-count-2\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /\.university-compare-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/s);
  const label = css.match(/\.university-compare-card\s+dt\s*\{([^}]+)\}/)?.[1] ?? "";
  assert.match(label, /font:\s*\.8125rem\/1\.4\s+var\(--univ-sans\)/);
  assert.doesNotMatch(label, /var\(--univ-mono\)|font:\s*\.7rem/);
  assert.match(css, /@media\s*\(max-width:\s*900px\)\s*\{[^}]*\.university-compare-grid\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
});

test("Clear filters is disabled at defaults and uses the shared disabled treatment", async () => {
  const component = await readFile(new URL("../../../src/features/universities/UniversityCatalog.tsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../../../src/features/universities/university-catalog.css", import.meta.url), "utf8");
  assert.match(component, /const canClearFilters = hasActiveFilters\(filters\) \|\| Boolean\(universityTermInput\.trim\(\) \|\| programTermInput\.trim\(\)\)/);
  assert.match(component, /<button type="button" disabled=\{!canClearFilters\} onClick=\{clearFilters\}>\{t\.reset\}<\/button>/);
  assert.match(css, /\.university-results-heading \.university-filter-actions > button:disabled\s*\{[^}]*opacity:\s*1/s);
});
