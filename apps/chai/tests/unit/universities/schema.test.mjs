import test from "node:test";
import assert from "node:assert/strict";
import { decodeUniversityApplicationsV1, decodeUniversityCatalogV1, decodeUniversityFavoritesV1 } from "../../../src/features/universities/schema.mjs";

const fixture = {
  total: 1, cursor: 0, limit: 12, next_cursor: null,
  facets: { provinces: ["Zhejiang"], cities: ["Hangzhou"], majors: ["Biology"], languages: ["English"], intakes: ["Fall 2027"], partner_code: "secret-facet" },
  records: [{
    public_id: "SOY-CN-10001", university_name: { en: "Synthetic University", ru: "Тестовый университет", tj: "Донишгоҳи намунавӣ", internal_code: "SECRET" },
    city: "Hangzhou", province: "Zhejiang", country: "China", internal_id: "db-id", source_program_code: "PRIVATE-SOURCE", partner_code: "WHOLESALE-CODE",
    program: {
      program_ref: "public-program-01", soy_program_code: "SY-DEG-HZ-10-27-001", offer_status: "Available", catalog_type: "bachelor", degree_level: "Bachelor", name: { en: "Biology", ru: "Биология" }, majors: ["Biology"], languages: ["English"],
      fees: [
        { fee_type: "tuition", presence_status: "specified", amount: 30000, currency: "CNY", fee_period: "year", annual_tuition_cny: 30000, conditions: ["Pay annually"], wholesale_price: 1 },
        { fee_type: "wholesale_price", presence_status: "specified", amount: 1, currency: "CNY", fee_period: "year", annual_tuition_cny: 1 },
      ],
      intakes: [{ intake_label: "Fall 2027", availability_status: "open", application_deadline: "2027-06-01" }],
      requirements: [{ requirement_type: "hsk", presence_status: "specified", details: { minimum_level: 4, private_note: "should-not-pass" } }],
      source_partner_code: "SECRET", wholesale_price_cny: 1,
    },
  }],
};

test("catalog decoder projects public fields and omits private identifiers and commercial fields", () => {
  const decoded = decodeUniversityCatalogV1(fixture);
  assert.equal(decoded.records.length, 1);
  const publicRecord = decoded.records[0];
  assert.equal(publicRecord.public_id, "SOY-CN-10001");
  assert.equal(publicRecord.program.program_ref, "public-program-01");
  assert.equal(publicRecord.program.fees[0].annual_tuition_cny, 30000);
  assert.deepEqual(decoded.facets.program_types, []);
  assert.deepEqual(decoded.facets.annual_tuition_cny, { min: null, max: null });
  assert.equal(publicRecord.program.fees.length, 1); // unknown commercial fee types are omitted
  assert.equal(publicRecord.program.fees[0].presence_status, "specified");
  const serialized = JSON.stringify(decoded);
  for (const secret of ["SECRET", "PRIVATE-SOURCE", "WHOLESALE-CODE", "private_note", "wholesale_price_cny"]) assert.equal(serialized.includes(secret), false);
  assert.equal("partner_code" in publicRecord, false);
});

test("catalog decoder retains published legacy offers with a null program reference as read-only data", () => {
  const decoded = decodeUniversityCatalogV1({
    ...fixture,
    total: 1,
    records: [{
      ...fixture.records[0],
      program: {
        ...fixture.records[0].program,
        program_ref: null,
        soy_program_code: "SY-DEG-HZ-LEGACY-01",
      },
    }],
  });
  assert.equal(decoded.records.length, 1);
  assert.equal(decoded.records[0].program.program_ref, null);
  assert.equal(decoded.records[0].university_name.en, "Synthetic University");
  assert.equal(decoded.records[0].program.name.en, "Biology");
  assert.equal(decoded.records[0].program.fees[0].annual_tuition_cny, 30000);
  assert.equal(decoded.records[0].program.intakes[0].intake_label, "Fall 2027");
});

test("catalog decoder accepts only supported program facets and valid annual CNY bounds", () => {
  const decoded = decodeUniversityCatalogV1({
    records: [], total: 0, facets: {
      provinces: [], cities: [], majors: [], languages: [], intakes: [],
      program_types: ["bachelor", "internal_partner_type"],
      annual_tuition_cny: { min: 18000, max: 42000 },
    },
  });
  assert.deepEqual(decoded.facets.program_types, ["bachelor"]);
  assert.deepEqual(decoded.facets.annual_tuition_cny, { min: 18000, max: 42000 });
  const invalid = decodeUniversityCatalogV1({ records: [], total: 0, facets: {
    provinces: [], cities: [], majors: [], languages: [], intakes: [],
    program_types: [], annual_tuition_cny: { min: 50000, max: 40000 },
  } });
  assert.deepEqual(invalid.facets.annual_tuition_cny, { min: null, max: null });
});

test("eligibility-sort catalog projects only documented match states and notice enums", () => {
  const decoded = decodeUniversityCatalogV1({
    ...fixture,
    recommendation_notice: "profile_match_not_admission_probability",
    records: fixture.records.map((record) => ({ ...record, personalized_match: {
      status: "insufficient_information", budget_status: "unknown", preference_status: "not_requested",
      checks: [{ requirement_type: "hsk", status: "unknown", reason: "requirement_not_recorded" }],
      admission_probability: null, probability_status: "insufficient_data", internal_partner_code: "private",
    } })),
  });
  assert.equal(decoded.recommendation_notice, "profile_match_not_admission_probability");
  assert.equal(decoded.records[0].personalized_match.status, "insufficient_information");
  assert.equal(decoded.records[0].personalized_match.admission_probability, null);
  assert.equal(JSON.stringify(decoded).includes("internal_partner_code"), false);
  const unknownNotice = decodeUniversityCatalogV1({ ...fixture, recommendation_notice: "private server detail" });
  assert.equal(unknownNotice.recommendation_notice, null);
});

test("application history retains only applicant-safe public request fields", () => {
  const history = decodeUniversityApplicationsV1({ applications: [{ id: "request-1", public_id: "SOY-CN-10001", program_ref: "program-01", status: "pending", created_at: "2026-01-01", applicant_email: "private@example.invalid", partner_code: "private" }] });
  assert.deepEqual(history, [{ id: "request-1", public_id: "SOY-CN-10001", program_ref: "program-01", status: "pending", created_at: "2026-01-01" }]);
});

test("favorites keep stable public university and program references only", () => {
  assert.deepEqual(decodeUniversityFavoritesV1({ favorites: [{ public_id: "SOY-CN-10001", program_ref: "program-01", created_at: "2026-01-01", internal_code: "hidden" }] }), [{ public_id: "SOY-CN-10001", program_ref: "program-01", created_at: "2026-01-01" }]);
});


test("catalog photo URLs preserve valid opaque IDs and reject unsafe URL paths", () => {
  const safe = (photo_url) => decodeUniversityCatalogV1({ ...fixture, records: [{ ...fixture.records[0], program: { ...fixture.records[0].program, photo_url } }] }).records[0].program.photo_url;
  for (const valid of [
    "/api/v1/university-program-photos/photo-01.webp",
    "/api/v1/university-program-photos/campus.v2:west_01",
    "/api/v1/university-program-photos/opaque..segment",
  ]) assert.equal(safe(valid), valid);
  for (const unsafe of [
    "/api/v1/university-program-photos/.",
    "/api/v1/university-program-photos/..",
    "/api/v1/university-program-photos/../secret",
    "/api/v1/university-program-photos/%2e%2e/secret",
    "/api/v1/university-program-photos/%252e%252e/secret",
    "/api/v1/university-program-photos/%2E/secret",
    "/api/v1/university-program-photos\\..\\secret",
    "/api/v1/university-program-photos/../../secret",
    "/api/v1/university-program-photos/..%2fsecret",
    "/api/v1/university-program-photos/%2e%2e%2fsecret",
    "/api/v1/university-program-photos/photo.webp?next=/secret",
    "/api/v1/university-program-photos/photo.webp#fragment",
    "https://example.invalid/api/v1/university-program-photos/photo.webp",
    "//example.invalid/api/v1/university-program-photos/photo.webp",
    "/api/v1/other/photo.webp",
    "/api/v1/university-program-photos/a/../photo.webp",
  ]) assert.equal(safe(unsafe), null, `expected rejected photo URL: ${unsafe}`);
});

test("retains only public locale fields and keeps canonical filter values", () => {
  const decoded = decodeUniversityCatalogV1({
    ...fixture,
    facets: {...fixture.facets, location_labels: {Zhejiang: {en: "Zhejiang", ru: "Чжэцзян", tj: "Чжэцзян", private: "SECRET"}}},
    records: [{...fixture.records[0], location_i18n: {country: {en: "China", tj: "Чин", private: "SECRET"}},
      source_facts: [{field: "duration", text: "Two years", text_i18n: {en: "Two years", tj: "Ду сол", private: "SECRET"}}]}]
  });
  assert.deepEqual(decoded.facets.provinces, ["Zhejiang"]);
  assert.equal(decoded.facets.location_labels.Zhejiang.tj, "Чжэцзян");
  assert.equal(decoded.records[0].source_facts[0].text_i18n.tj, "Ду сол");
  assert.equal(JSON.stringify(decoded).includes("SECRET"), false);
});

test("keeps complete translated source summaries up to the public fact limit", () => {
  const long = "Т".repeat(900);
  const decoded = decodeUniversityCatalogV1({...fixture, records: [{...fixture.records[0],
    source_facts: [{field:"requirements",text:"Public requirements",text_i18n:{en:"Public requirements",ru:long,tj:long}}]}]});
  assert.equal(decoded.records[0].source_facts[0].text_i18n.ru, long);
  assert.equal(decoded.records[0].source_facts[0].text_i18n.tj, long);
});
