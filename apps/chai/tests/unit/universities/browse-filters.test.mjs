import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const cssUrl = new URL("../../../src/features/universities/university-catalog.css", import.meta.url);
const componentUrl = new URL("../../../src/features/universities/UniversityCatalog.tsx", import.meta.url);
const schemaUrl = new URL("../../../src/features/universities/schema.d.mts", import.meta.url);

test("Browse by keeps complete facet lists in page flow and reserves a readable desktop column", async () => {
  const css = await readFile(cssUrl, "utf8");
  const layout = css.match(/\.university-catalog-layout\s*\{([^}]+)\}/)?.[1] ?? "";
  const panel = css.match(/\.university-browse\s*\{([^}]+)\}/)?.[1] ?? "";
  const choices = css.match(/\.university-check-list\s*\{([^}]+)\}/)?.[1] ?? "";

  assert.match(layout, /minmax\(20rem,\s*1fr\)/);
  assert.match(panel, /padding:\s*1\.2rem/);
  assert.match(choices, /flex-wrap:\s*wrap/);
  assert.doesNotMatch(choices, /max-height|overflow:\s*(auto|scroll)/);
});

test("Browse by uses compact three-column desktop facets and keeps mobile drawer layout", async () => {
  const css = await readFile(cssUrl, "utf8");
  const desktop = css.match(/@media \(min-width: 1050px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
  const mobile = css.match(/@media \(max-width: 720px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";

  assert.match(desktop, /\.university-filter-options\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/s);
  assert.match(desktop, /\.university-budget-filter\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/s);
  assert.match(desktop, /\.university-check\s*\{[^}]*min-height:\s*2\.75rem/s);
  assert.match(mobile, /\.university-filter-options\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
  assert.match(mobile, /\.university-browse\s*\{\s*display:\s*none/s);
  assert.match(css, /\.university-mobile-filter-dialog\s*\{/);
});

test("Browse by binds only published facet and supported filter fields", async () => {
  const component = await readFile(componentUrl, "utf8");
  const schema = await readFile(schemaUrl, "utf8");

  assert.match(component, /values=\{facets\?\.provinces \?\? \[\]\}/);
  assert.match(component, /values=\{facets\?\.cities \?\? \[\]\}/);
  assert.match(component, /facets\?\.program_types \?\? \[\]/);
  assert.match(component, /facets\?\.annual_tuition_cny/);
  assert.match(component, /values=\{facets\?\.intakes \?\? \[\]\}/);
  assert.match(component, /type="range"/);
  assert.match(component, /setAnnualBudget\(previous,[^\n]+\{ min: budgetMinimum, max: budgetMaximum \}\)/);
  assert.doesNotMatch(component, /ANNUAL_BUDGET_MAX_CNY|style=\{\{ left:/);
  assert.match(schema, /program_types: string\[\]/);
  assert.match(schema, /annual_tuition_cny: \{ min: number \| null; max: number \| null \}/);
});

test("catalogue cards use responsive desktop columns and a single mobile row", async () => {
  const css = await readFile(cssUrl, "utf8");
  const cards = css.match(/\.university-offer-card-list\s*\{([^}]+)\}/)?.[1] ?? "";
  const mobile = css.match(/@media \(max-width: 720px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";

  assert.match(cards, /repeat\(auto-fit,\s*minmax\(min\(100%,\s*22rem\),\s*1fr\)\)/);
  assert.match(mobile, /\.university-offer-card-list\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(mobile, /\.university-search-fields \.university-mobile-search-field\s*\{[^}]*grid-column:\s*1\s*\/\s*-1;[^}]*grid-row:\s*1;[^}]*width:\s*100%/s);
  assert.match(mobile, /\.university-mobile-search-field input\s*\{[^}]*width:\s*100%/s);
  assert.match(mobile, /\.university-search \.university-add-search\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*2;/s);
  assert.match(mobile, /\.university-mobile-filter-trigger\s*\{[^}]*grid-column:\s*1;[^}]*grid-row:\s*2;/s);
  assert.match(mobile, /\.university-mobile-filter-trigger\s*\{[^}]*display:\s*inline-flex/s);
  assert.match(css, /\.university-search \.university-mobile-search-field[^}]*display:\s*none/);
  assert.match(mobile, /\.university-search-fields \.university-mobile-search-field\s*\{[^}]*display:\s*block/);
  assert.match(css, /@media \(max-width: 400px\)\s*\{[^}]*\.university-search \.university-add-search\s*\{[^}]*font-size:\s*\.82rem/s);
  assert.match(css, /\.university-mobile-filter-dialog::backdrop/);
  assert.match(mobile, /\.university-catalog\s*\{[^}]*padding:[^;]*calc\(6\.5rem \+ env\(safe-area-inset-bottom\)\)/s);
  assert.doesNotMatch(css, /\.university-check-list\s*\{[^}]*max-height|\.university-check-list\s*\{[^}]*overflow:\s*(auto|scroll)/);
});
