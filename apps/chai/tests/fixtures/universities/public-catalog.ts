import type { UniversityCatalogV1, UniversityRecordV1 } from "../../../src/features/universities/schema.mjs";

// Synthetic schema-shaped data for UI tests and isolated layout review only.
export const browseFixtureRecords: UniversityRecordV1[] = [
  {
    public_id: "SOY-CN-10001", university_name: { en: "Synthetic University" }, city: "Hangzhou", province: "Zhejiang", country: "China",
    popularity_score: null, last_verified_at: null, personalized_match: null,
    program: {
      program_ref: "synthetic-program-01", soy_program_code: "SY-DEG-HZ-10-27-001", offer_status: "Available", name: { en: "Synthetic Biology Program" },
      catalog_type: "bachelor", degree_level: "Bachelor", majors: ["Biology"], academic_fields: [], languages: ["English"], duration: { min_years: 4, max_years: 4 },
      fees: [{ fee_type: "tuition", cost_class: null, presence_status: "specified", amount: 30000, currency: "CNY", fee_period: "year", annual_tuition_cny: 30000, conditions: [] }],
      intakes: [{ intake_label: "Fall 2027", intake_start: null, application_deadline: "2027-06-01", availability_status: "open", expired: false }],
      requirements: [], photo_url: null, photo_image_kind: null,
    },
  },
  {
    public_id: "SOY-CN-10002", university_name: { en: "Synthetic University Annex" }, city: "Nanjing", province: "Jiangsu", country: "China",
    popularity_score: null, last_verified_at: null, personalized_match: null,
    program: {
      program_ref: "synthetic-program-02", soy_program_code: "SY-DEG-NJ-10-27-002", offer_status: "Available", name: { en: "Synthetic Chemistry Program" },
      catalog_type: "master", degree_level: "Master", majors: ["Chemistry"], academic_fields: [], languages: ["Chinese"], duration: { min_years: 2, max_years: 2 },
      fees: [{ fee_type: "tuition", cost_class: null, presence_status: "specified", amount: 48000, currency: "CNY", fee_period: "year", annual_tuition_cny: 48000, conditions: [] }],
      intakes: [{ intake_label: "Spring 2028", intake_start: null, application_deadline: "2027-11-01", availability_status: "open", expired: false }],
      requirements: [], photo_url: null, photo_image_kind: null,
    },
  },
];

export const browseFixtureFacets: UniversityCatalogV1["facets"] = {
  provinces: ["Zhejiang", "Jiangsu"], cities: ["Hangzhou", "Nanjing"], program_types: ["bachelor", "master"],
  majors: ["Biology", "Chemistry"], languages: ["English", "Chinese"], intakes: ["Fall 2027", "Spring 2028"],
  annual_tuition_cny: { min: 30000, max: 48000 },
};
