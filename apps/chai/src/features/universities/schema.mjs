import { decodePersonalizedMatch, decodeRecommendationNotice } from "./academic-profile.mjs";
const locales = ["en", "ru", "tj", "zh"];
const publicFeeTypes = new Set(["tuition", "accommodation", "insurance", "application", "registration", "other", "deposit", "financial_guarantee"]);
const publicCostClasses = new Set(["mandatory", "optional", "refundable_deposit", "financial_guarantee"]);
const publicProgramTypes = new Set(["language", "foundation", "1+4", "bachelor", "master", "phd"]);
const text = (value, max = 500) => typeof value === "string" ? value.slice(0, max) : "";
const optionalText = (value, max = 500) => typeof value === "string" ? value.slice(0, max) : null;
const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const localized = (value, max = 500) => {
  const input = object(value);
  return Object.fromEntries(locales.filter((locale) => typeof input[locale] === "string").map((locale) => [locale, text(input[locale], max)]));
};
const list = (value, mapper = (item) => text(item)) => Array.isArray(value) ? value.slice(0, 200).map(mapper).filter((item) => item !== null) : [];

function decodeFee(input) {
  const fee = object(input);
  const amount = Number(fee.amount);
  const annual = fee.annual_tuition_cny === null || fee.annual_tuition_cny === undefined || fee.annual_tuition_cny === "" ? NaN : Number(fee.annual_tuition_cny);
  const feeType = text(fee.fee_type, 60);
  if (!publicFeeTypes.has(feeType)) return null;
  const specified = publicFeeTypes.has(feeType) && fee.presence_status === "specified" && Number.isFinite(amount) && amount >= 0 && fee.currency === "CNY";
  return {
    fee_type: feeType,
    cost_class: publicCostClasses.has(fee.cost_class) ? fee.cost_class : null,
    presence_status: specified ? "specified" : (fee.presence_status === "not_applicable" ? "not_applicable" : "unknown"),
    amount: specified ? amount : null,
    currency: specified ? "CNY" : null,
    fee_period: specified ? text(fee.fee_period, 80) : "",
    annual_tuition_cny: Number.isFinite(annual) && annual >= 0 ? annual : null,
    conditions: list(fee.conditions, (item) => text(item, 200)),
  };
}

function decodeIntake(input) {
  const intake = object(input);
  const status = ["open", "upcoming", "closed", "unconfirmed", "expired"].includes(intake.derived_status) ? intake.derived_status : intake.availability_status;
  return {
    intake_label: text(intake.intake_label, 100),
    intake_start: optionalText(intake.intake_start, 40),
    application_deadline: optionalText(intake.application_deadline, 40),
    availability_status: ["open", "upcoming", "closed", "unconfirmed", "expired"].includes(status) ? status : "unconfirmed",
    expired: intake.expired === true,
  };
}

function decodeRequirement(input) {
  const req = object(input);
  const details = object(req.details);
  const safeDetails = {};
  for (const key of ["minimum_score", "minimum_level", "test_version", "subjects", "minimum_age", "maximum_age", "required_documents", "grading_scale"]) {
    const value = details[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") safeDetails[key] = value;
    else if (Array.isArray(value)) safeDetails[key] = value.filter((item) => typeof item === "string" || typeof item === "number").slice(0, 30);
    else if (key === "grading_scale" && value && typeof value === "object") {
      const scale = object(value);
      safeDetails[key] = Object.fromEntries(["name", "id", "min", "max"].filter((part) => typeof scale[part] === "string" || typeof scale[part] === "number").map((part) => [part, scale[part]]));
    }
  }
  return {
    requirement_type: text(req.requirement_type, 60),
    presence_status: ["specified", "not_required", "unknown"].includes(req.presence_status) ? req.presence_status : "unknown",
    details: safeDetails,
  };
}

function isSafePhotoPath(value) {
  if (typeof value !== "string" || value.includes("\\") || /[%?#]/.test(value)) return false;
  const prefix = "/api/v1/university-program-photos/";
  if (!value.startsWith(prefix)) return false;
  const identifier = value.slice(prefix.length);
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(identifier) || identifier === "." || identifier === "..") return false;
  try {
    const parsed = new URL(value, "https://chai.invalid");
    return parsed.origin === "https://chai.invalid" && parsed.pathname === value && parsed.search === "" && parsed.hash === "";
  } catch {
    return false;
  }
}

function decodeProgram(input) {
  const program = object(input);
  const programRef = optionalText(program.program_ref, 120);
  return {
    program_ref: programRef,
    soy_program_code: text(program.soy_program_code, 80),
    offer_status: program.offer_status === "Available" ? "Available" : "Closed",
    name: localized(program.name),
    catalog_type: text(program.catalog_type, 40),
    degree_level: text(program.degree_level, 80),
    majors: list(program.majors, (item) => text(item, 160)),
    academic_fields: list(program.academic_fields, (item) => {
      const field = object(item);
      return { code: text(field.code, 80), labels: localized(field.labels) };
    }),
    languages: list(program.languages, (item) => text(item, 80)),
    duration: (() => {
      const d = object(program.duration);
      return Number.isFinite(Number(d.min_years)) && Number.isFinite(Number(d.max_years)) ? { min_years: Number(d.min_years), max_years: Number(d.max_years) } : null;
    })(),
    fees: list(program.fees, decodeFee),
    intakes: list(program.intakes, decodeIntake),
    requirements: list(program.requirements, decodeRequirement),
    photo_url: isSafePhotoPath(program.photo_url) ? program.photo_url : null,
    photo_image_kind: ["campus", "city"].includes(program.photo_image_kind) ? program.photo_image_kind : null,
  };
}

const officialUrl = value => {
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && !u.port && /(?:^|\.)edu\.cn$/.test(u.hostname) ? u.href : null; }
  catch { return null; }
};
function decodeRecord(input) {
  const record = object(input);
  const publicId = optionalText(record.public_id, 120);
  const program = decodeProgram(record.program);
  if (!publicId || !program || program.offer_status !== "Available") return null;
  return {
    public_id: publicId,
    listing_kind: record.listing_kind === 'confirmed_application' && officialUrl(record.application_url) ? 'confirmed_application' : record.listing_kind === 'informational' ? 'informational' : null,
    application_url: officialUrl(record.application_url),
    source_urls: list(record.source_urls, officialUrl),
    source_facts: Array.isArray(record.source_facts) ? record.source_facts.slice(0,40).map(f=>({field:text(f.field,80),text:text(f.text,2000),text_i18n:localized(f.text_i18n,2000)})).filter(f=>f.text) : [],
    university_name: localized(record.university_name),
    location_i18n: Object.fromEntries(["city","province","country"].map(k=>[k,localized(object(record.location_i18n)[k])])),
    city: text(record.city, 120),
    province: text(record.province, 120),
    country: text(record.country, 120),
    popularity_score: Number.isFinite(Number(record.popularity_score)) && Number(record.popularity_score) >= 3 ? Number(record.popularity_score) : null,
    last_verified_at: optionalText(record.last_verified_at, 50),
    personalized_match: decodePersonalizedMatch(record.personalized_match),
    program,
  };
}

export function decodeUniversityCatalogV1(input) {
  const payload = object(input);
  if (!Array.isArray(payload.records) || !Number.isSafeInteger(payload.total) || payload.total < 0) throw new TypeError("Invalid university catalog response");
  const facets = object(payload.facets);
  const decoded = payload.records.map(decodeRecord).filter(Boolean);
  return {
    records: decoded,
    total: payload.total,
    facets: {
      location_labels: Object.fromEntries([...list(facets.provinces),...list(facets.cities)].map(key=>[key,localized(object(facets.location_labels)[key])])),
      provinces: list(facets.provinces),
      cities: list(facets.cities),
      program_types: list(facets.program_types).filter((value) => publicProgramTypes.has(value)),
      majors: list(facets.majors),
      languages: list(facets.languages),
      intakes: list(facets.intakes),
      annual_tuition_cny: decodeAnnualTuitionBounds(facets.annual_tuition_cny),
    },
    cursor: Number.isSafeInteger(payload.cursor) ? payload.cursor : 0,
    limit: Number.isSafeInteger(payload.limit) ? payload.limit : decoded.length,
    next_cursor: Number.isSafeInteger(payload.next_cursor) ? payload.next_cursor : null,
    recommendation_notice: decodeRecommendationNotice(payload.recommendation_notice),
  };
}

function decodeAnnualTuitionBounds(input) {
  const bounds = object(input);
  const min = bounds.min === null || bounds.min === undefined ? null : Number(bounds.min);
  const max = bounds.max === null || bounds.max === undefined ? null : Number(bounds.max);
  if (!Number.isFinite(min) || min < 0 || !Number.isFinite(max) || max < min) return { min: null, max: null };
  return { min, max };
}

export function decodeUniversityApplicationsV1(input) {
  const payload = object(input);
  if (!Array.isArray(payload.applications)) throw new TypeError("Invalid university applications response");
  return payload.applications.slice(0, 500).map((item) => {
    const app = object(item);
    if (typeof app.id !== "string" || typeof app.public_id !== "string") return null;
    return { id: text(app.id, 120), public_id: text(app.public_id, 120), program_ref: optionalText(app.program_ref, 120), status: text(app.status, 60), created_at: text(app.created_at, 50) };
  }).filter(Boolean);
}

export function decodeUniversityFavoritesV1(input) {
  const payload = object(input);
  if (!Array.isArray(payload.favorites)) throw new TypeError("Invalid university favorites response");
  return payload.favorites.slice(0, 1000).map((item) => {
    const favorite = object(item);
    if (typeof favorite.public_id !== "string") return null;
    return { public_id: text(favorite.public_id, 120), program_ref: optionalText(favorite.program_ref, 120), created_at: text(favorite.created_at, 50) };
  }).filter(Boolean);
}
