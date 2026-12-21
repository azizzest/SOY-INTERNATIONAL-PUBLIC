import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const cssUrl = new URL("../../../src/features/universities/university-catalog.css", import.meta.url);
const componentUrl = new URL("../../../src/features/universities/UniversityCatalog.tsx", import.meta.url);

test("mobile sort row and native selector can shrink inside 320px and 390px layouts", async () => {
  const css = await readFile(cssUrl, "utf8");
  const mobile = css.match(/@media\s*\(max-width:\s*720px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
  const labelRule = mobile.match(/\.university-filter-actions \.university-sort-control\s*\{([^}]+)\}/)?.[1] ?? "";
  const selectRule = mobile.match(/\.university-filter-actions \.university-sort-control select\s*\{([^}]+)\}/)?.[1] ?? "";

  assert.match(labelRule, /min-width:\s*0/);
  assert.match(labelRule, /max-width:\s*100%/);
  assert.match(labelRule, /width:\s*100%/);
  assert.match(selectRule, /flex:\s*1 1 0%/);
  assert.match(selectRule, /min-width:\s*0/);
  assert.match(selectRule, /max-width:\s*100%/);
  assert.match(selectRule, /width:\s*100%/);

  // The actual control remains a native select, retaining browser keyboard behavior.
  const component = await readFile(componentUrl, "utf8");
  assert.match(component, /<select id="university-sort" value=\{filters\.sort\} onChange=/);
  assert.match(component, /<option value="recommended">/);
});

test("390px-and-narrower results actions tighten their vertical rhythm above fixed navigation", async () => {
  const css = await readFile(cssUrl, "utf8");
  const compact = css.match(/@media\s*\(max-width:\s*400px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
  const search = compact.match(/\.university-search\s*\{([^}]+)\}/)?.[1] ?? "";
  const heading = compact.match(/\.university-results-heading\s*\{([^}]+)\}/)?.[1] ?? "";
  const actions = compact.match(/\.university-results-heading \.university-filter-actions\s*\{([^}]+)\}/)?.[1] ?? "";
  const buttons = compact.match(/\.university-results-heading \.university-filter-actions > button\s*\{([^}]+)\}/)?.[1] ?? "";
  const sort = compact.match(/\.university-results-heading \.university-filter-actions \.university-sort-control\s*\{([^}]+)\}/)?.[1] ?? "";
  assert.match(search, /padding:\s*\.35rem/);
  assert.match(heading, /gap:\s*0/);
  assert.match(heading, /margin-block-end:\s*\.05rem/);
  assert.match(heading, /padding-block-end:\s*\.05rem/);
  assert.match(actions, /margin-block:\s*0/);
  assert.match(actions, /padding-block-start:\s*0/);
  assert.match(buttons, /order:\s*0/);
  assert.match(sort, /order:\s*1/);
});
