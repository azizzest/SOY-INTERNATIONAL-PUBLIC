import test from "node:test";
import assert from "node:assert/strict";
import {
  addSearchTerm,
  createEmptyFilters,
  hasActiveFilters,
  removeFilter,
  setAnnualBudget,
  setProgramType,
  setSort,
  toggleFilterValue,
  toUniversityQueryV1,
} from "../../../src/features/universities/catalog-model.mjs";

test("clear filters is inactive only when query, facets, budget, and sort are at defaults", () => {
  const empty = createEmptyFilters();
  assert.equal(hasActiveFilters(empty), false);
  assert.equal(hasActiveFilters(addSearchTerm(empty, "Biology")), true);
  assert.equal(hasActiveFilters(toggleFilterValue(empty, "provinces", "Zhejiang")), true);
  assert.equal(hasActiveFilters(setAnnualBudget(empty, 10000, 50000, { min: 5000, max: 80000 })), true);
  assert.equal(hasActiveFilters(setSort(empty, "price_asc")), true);
  assert.equal(hasActiveFilters({ ...empty, cursor: 12 }), false);
});

 test("search chips accumulate with OR query semantics and remain individually removable", () => {
  let state = createEmptyFilters();
  state = addSearchTerm(state, "  Shanghai  ");
  state = addSearchTerm(state, "Computer Science");
  state = addSearchTerm(state, "shanghai");
  assert.deepEqual(state.searchTerms, ["Shanghai", "Computer Science"]);
  assert.equal(toUniversityQueryV1(state).q, "Shanghai|Computer Science");
  state = removeFilter(state, "search", "Shanghai");
  assert.equal(toUniversityQueryV1(state).q, "Computer Science");
});

test("geographic, major, language and intake selections serialize as multi-value filters", () => {
  let state = createEmptyFilters();
  state = setProgramType(state, "bachelor");
  for (const province of ["Zhejiang", "Jiangsu"]) state = toggleFilterValue(state, "provinces", province);
  state = toggleFilterValue(state, "cities", "Hangzhou");
  state = toggleFilterValue(state, "majors", "Computer Science");
  state = toggleFilterValue(state, "languages", "English");
  state = toggleFilterValue(state, "intake", "Fall 2027");
  assert.deepEqual(toUniversityQueryV1(state), {
    province: "Zhejiang|Jiangsu", city: "Hangzhou", program_type: "bachelor", major: "Computer Science",
    language: "English", intake: "Fall 2027", cursor: 0, limit: 12,
  });
});

test("changing program type clears invalid conditional filters", () => {
  let state = setProgramType(createEmptyFilters(), "bachelor");
  state = toggleFilterValue(state, "majors", "Biology");
  state = toggleFilterValue(state, "languages", "English");
  state = setProgramType(state, "1+4");
  assert.deepEqual(state.majors, ["Biology"]);
  assert.deepEqual(state.languages, []);
  assert.equal("language" in toUniversityQueryV1(state), false);
  state = setProgramType(state, "language");
  assert.deepEqual(state.majors, []);
});

test("annual budget preserves unknown amounts as unknown and sorts by server annual CNY rules", () => {
  let state = createEmptyFilters();
  assert.equal("min_annual_tuition" in toUniversityQueryV1(state), false);
  state = setAnnualBudget(state, 10000, 50000, { min: 5000, max: 80000 });
  assert.equal(toUniversityQueryV1(state).min_annual_tuition, 10000);
  assert.equal(toUniversityQueryV1(state).max_annual_tuition, 50000);
  state = setSort(state, "price_asc");
  assert.equal(toUniversityQueryV1(state).sort, "price_asc");
  state = setSort(state, "popularity");
  assert.equal(toUniversityQueryV1(state).sort, "popularity");
});

test("annual budget uses API-provided bounds and does not invent defaults", () => {
  const empty = createEmptyFilters();
  assert.equal(setAnnualBudget(empty, 10000, 50000), empty);
  const selected = setAnnualBudget(empty, 12000, 64000, { min: 12000, max: 64000 });
  assert.equal(selected.minAnnualCny, null);
  assert.equal(selected.maxAnnualCny, null);
  const outOfRange = setAnnualBudget(empty, -1, 90000, { min: 12000, max: 64000 });
  assert.equal(outOfRange.minAnnualCny, null);
  assert.equal(outOfRange.maxAnnualCny, null);
});

test("search terms cannot inject the pipe delimiter or exceed Worker query bounds", () => {
  let state = createEmptyFilters();
  state = addSearchTerm(state, "|  ");
  assert.deepEqual(state.searchTerms, []);
  for (let index = 0; index < 8; index += 1) state = addSearchTerm(state, String(index).repeat(100));
  assert.equal(state.searchTerms.length, 7);
  assert.ok(toUniversityQueryV1(state).q.length <= 800);
});
