import type { PersonalizedMatchV1, RecommendationNoticeV1 } from "./academic-profile.mjs";
export interface UniversityFeeV1 {
  fee_type: string; cost_class: string | null; presence_status: "specified" | "not_applicable" | "unknown";
  amount: number | null; currency: "CNY" | null; fee_period: string; annual_tuition_cny: number | null; conditions: string[];
}
export interface UniversityIntakeV1 { intake_label: string; intake_start: string | null; application_deadline: string | null; availability_status: string; expired: boolean; }
export interface UniversityRequirementV1 { requirement_type: string; presence_status: string; details: Record<string, string | number | boolean | (string | number)[] | Record<string, string | number>>; }
export interface UniversityProgramV1 {
  program_ref: string | null; soy_program_code: string; offer_status: "Available" | "Closed"; name: Record<string, string>; catalog_type: string;
  degree_level: string; majors: string[]; academic_fields: { code: string; labels: Record<string, string> }[]; languages: string[];
  duration: { min_years: number; max_years: number } | null; fees: UniversityFeeV1[]; intakes: UniversityIntakeV1[];
  requirements: UniversityRequirementV1[]; photo_url: string | null; photo_image_kind: "campus" | "city" | null;
}
export interface UniversityRecordV1 {
  listing_kind?: "informational" | "confirmed_application" | null; application_url?: string | null;
  source_urls?: string[]; source_facts?: {field: string; text: string; text_i18n?: Record<string, string>}[];
  location_i18n?: Partial<Record<"city" | "province" | "country", Record<string, string>>>;
  public_id: string; university_name: Record<string, string>; city: string; province: string; country: string;
  popularity_score: number | null; last_verified_at: string | null; personalized_match: PersonalizedMatchV1 | null; program: UniversityProgramV1;
}
export interface UniversityCatalogV1 {
  records: UniversityRecordV1[]; total: number; facets: {
    location_labels?: Record<string, Record<string, string>>;
    provinces: string[]; cities: string[]; program_types: string[]; majors: string[]; languages: string[]; intakes: string[];
    annual_tuition_cny: { min: number | null; max: number | null };
  };
  cursor: number; limit: number; next_cursor: number | null; recommendation_notice: RecommendationNoticeV1 | null;
}
export interface UniversityApplicationV1 { id: string; public_id: string; program_ref: string | null; status: string; created_at: string; }
export interface UniversityFavoriteV1 { public_id: string; program_ref: string | null; created_at: string; }
export function decodeUniversityCatalogV1(input: unknown): UniversityCatalogV1;
export function decodeUniversityApplicationsV1(input: unknown): UniversityApplicationV1[];
export function decodeUniversityFavoritesV1(input: unknown): UniversityFavoriteV1[];
