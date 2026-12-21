import test from "node:test";
import assert from "node:assert/strict";
import { createUniversityApiV1 } from "../../../src/features/universities/api.ts";
import { createEmptyFilters, addSearchTerm, setProgramType, toggleFilterValue, setAnnualBudget, setSort } from "../../../src/features/universities/catalog-model.mjs";

const catalogFixture = { records: [], total: 0, facets: { provinces: [], cities: [], majors: [], languages: [], intakes: [] }, cursor: 0, limit: 12, next_cursor: null };
function fakeClient(responses = {}) {
  const calls = [];
  return {
    calls,
    api: { async request(path, options, decoder) {
      calls.push({ path, options });
      const response = responses[path] ?? { ok: true, value: options.method === "POST" && path.endsWith("university-applications") ? { ok: true, application: { id: "request-1", public_id: "SOY-CN-1", program_ref: "program-1", status: "pending", created_at: "2026-01-01" } } : path.endsWith("/universities") ? catalogFixture : path.endsWith("applications") ? { applications: [] } : path.endsWith("favorites") ? { favorites: [] } : { ok: true } };
      if (!response.ok) return response;
      try { return { ok: true, value: decoder.decode(response.value) }; }
      catch (cause) { return { ok: false, error: { kind: "decode", cause } }; }
    } },
  };
}

test("catalog API sends the verified v1 query fields and server sorting", async () => {
  const fake = fakeClient();
  const api = createUniversityApiV1(fake.api);
  let filters = createEmptyFilters();
  filters = addSearchTerm(addSearchTerm(filters, "Nanjing"), "engineering");
  filters = setProgramType(filters, "master");
  filters = toggleFilterValue(filters, "provinces", "Jiangsu");
  filters = toggleFilterValue(filters, "languages", "English");
  filters = setAnnualBudget(filters, 20000, 80000, { min: 10000, max: 100000 });
  filters = setSort(filters, "price_asc");
  const result = await api.search(filters);
  assert.equal(result.ok, true);
  assert.equal(fake.calls[0].path, "/api/v1/universities");
  assert.deepEqual(fake.calls[0].options.query, { q: "Nanjing|engineering", province: "Jiangsu", program_type: "master", language: "English", min_annual_tuition: 20000, max_annual_tuition: 80000, sort: "price_asc", cursor: 0, limit: 12 });
  assert.equal(fake.calls[0].options.cache, "no-store");
});

test("favorites and applications use only stable public references and minimal inquiry fields", async () => {
  const fake = fakeClient();
  const api = createUniversityApiV1(fake.api);
  await api.setFavorite("SOY-CN-1", "program-1", true);
  assert.equal(fake.calls[0].path, "/api/v1/university-favorites");
  assert.equal(fake.calls[0].options.method, "POST");
  assert.deepEqual(fake.calls[0].options.body, { public_id: "SOY-CN-1", program_ref: "program-1" });
  assert.equal(fake.calls[0].options.csrf, "required");
  await api.setFavorite("SOY-CN-1", "program-1", false);
  assert.equal(fake.calls[1].path, "/api/v1/university-favorites");
  assert.equal(fake.calls[1].options.method, "DELETE");
  assert.deepEqual(fake.calls[1].options.body, { public_id: "SOY-CN-1", program_ref: "program-1" });
  const result = await api.submitInquiry({ public_id: "SOY-CN-1", program_ref: "program-1", message: "  Please contact me.  ", applicant_email: "should-not-send", payment: "none" });
  assert.equal(result.ok, true);
  assert.deepEqual(fake.calls[2].options.body, { public_id: "SOY-CN-1", program_ref: "program-1", message: "Please contact me." });
  assert.equal(fake.calls[2].options.csrf, "required");
  assert.deepEqual(await api.listApplications(), { ok: true, value: [] });
  assert.deepEqual(await api.listFavorites(), { ok: true, value: [] });
  assert.deepEqual(fake.calls.slice(3).map(({ path, options }) => [path, options.method ?? "GET", options.cache]), [
    ["/api/v1/university-applications", "GET", "no-store"],
    ["/api/v1/university-favorites", "GET", "no-store"],
  ]);
});

test("duplicate inquiry response remains a server-owned conflict", async () => {
  const fake = fakeClient({ "/api/v1/university-applications": { ok: false, error: { kind: "http", status: 409, code: "duplicate_application" } } });
  const result = await createUniversityApiV1(fake.api).submitInquiry({ public_id: "SOY-CN-1", program_ref: "program-1" });
  assert.deepEqual(result, { ok: false, error: { kind: "http", status: 409, code: "duplicate_application" } });
});

test("academic profile GET is private no-store and save/delete are revisioned with CSRF", async () => {
  const profile = { education: { highest_completed: "bachelor" }, gpa: null, exams: { hsk: [], ielts: [], toefl: [], duolingo: [], csca: [] }, budget: null, preferences: { fields: [], majors: [] } };
  const response = { profile, revision: 4, updated_at: "2026-01-01T00:00:00.000Z" };
  const fake = fakeClient({
    "/api/v1/me/academic-profile": { ok: true, value: response },
  });
  const api = createUniversityApiV1(fake.api);
  assert.deepEqual(await api.getAcademicProfile(), { ok: true, value: response });
  assert.equal(fake.calls[0].path, "/api/v1/me/academic-profile");
  assert.equal(fake.calls[0].options.cache, "no-store");
  await api.saveAcademicProfile(profile, 4);
  assert.equal(fake.calls[1].options.method, "PUT");
  assert.equal(fake.calls[1].options.csrf, "required");
  assert.equal(fake.calls[1].options.cache, "no-store");
  assert.deepEqual(fake.calls[1].options.body, { profile, expected_revision: 4 });
  await api.deleteAcademicProfile(4);
  assert.equal(fake.calls[2].options.method, "DELETE");
  assert.equal(fake.calls[2].options.csrf, "required");
  assert.deepEqual(fake.calls[2].options.body, { expected_revision: 4 });
});

test("eligibility request sends only the verified public program refs and source candidate", async () => {
  const payload = { result: { status: "unknown", checks: [{ requirement_type: "hsk", status: "unknown", reason: "score_missing" }], admission_probability: null } };
  const fake = fakeClient({ "/api/v1/universities/eligibility": { ok: true, value: payload } });
  const api = createUniversityApiV1(fake.api);
  const candidate = { hsk_level: null, hsk_test_version: "", gpa: null, gpa_scale_id: "", gpa_scale_min: null, gpa_scale_max: null, tests: {}, documents: [] };
  assert.deepEqual(await api.checkEligibility("SOY-CN-1", "program-1", candidate), { ok: true, value: payload.result });
  assert.equal(fake.calls[0].path, "/api/v1/universities/eligibility");
  assert.equal(fake.calls[0].options.method, "POST");
  assert.equal(fake.calls[0].options.csrf, "required");
  assert.equal(fake.calls[0].options.cache, "no-store");
  assert.deepEqual(fake.calls[0].options.body, { public_id: "SOY-CN-1", program_ref: "program-1", candidate });
});
