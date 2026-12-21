export const PROGRAM_TYPES = ["language", "foundation", "1+4", "bachelor", "master", "phd"];
export const MAJOR_PROGRAM_TYPES = new Set(["1+4", "bachelor", "master", "phd"]);
export const LANGUAGE_PROGRAM_TYPES = new Set(["bachelor", "master", "phd"]);
export const CATALOG_SORTS = ["recommended", "price_asc", "price_desc", "popularity", "eligibility"];

export function createEmptyFilters() {
  return { searchTerms: [], provinces: [], cities: [], programType: "", majors: [], languages: [], intake: [], minAnnualCny: null, maxAnnualCny: null, sort: "recommended", cursor: 0, limit: 12 };
}

export function hasActiveFilters(filters) {
  return filters.searchTerms.length > 0 || filters.provinces.length > 0 || filters.cities.length > 0 || Boolean(filters.programType) || filters.majors.length > 0 || filters.languages.length > 0 || filters.intake.length > 0 || filters.minAnnualCny !== null || filters.maxAnnualCny !== null || filters.sort !== "recommended";
}

const unique = (values) => [...new Set(values)];
const clean = (value) => String(value ?? "").trim();

export function addSearchTerm(filters, rawTerm) {
  const term = clean(rawTerm).replaceAll("|", " ").trim().slice(0, 100);
  const queryLength = filters.searchTerms.reduce((total, item) => total + item.length, 0) + filters.searchTerms.length;
  if (!term || filters.searchTerms.length >= 8 || queryLength + term.length + (filters.searchTerms.length ? 1 : 0) > 800 || filters.searchTerms.some((item) => item.toLocaleLowerCase() === term.toLocaleLowerCase())) return filters;
  return { ...filters, searchTerms: [...filters.searchTerms, term], cursor: 0 };
}

export function removeSearchTerm(filters, term) {
  return { ...filters, searchTerms: filters.searchTerms.filter((item) => item !== term), cursor: 0 };
}

export function setProgramType(filters, programType) {
  const type = PROGRAM_TYPES.includes(programType) ? programType : "";
  return {
    ...filters,
    programType: type,
    majors: MAJOR_PROGRAM_TYPES.has(type) ? filters.majors : [],
    languages: LANGUAGE_PROGRAM_TYPES.has(type) ? filters.languages : [],
    cursor: 0,
  };
}

export function toggleFilterValue(filters, field, rawValue) {
  if (!["provinces", "cities", "majors", "languages", "intake"].includes(field)) return filters;
  const value = clean(rawValue);
  if (!value || value.includes("|")) return filters;
  const values = filters[field];
  const next = values.includes(value) ? values.filter((item) => item !== value) : unique([...values, value]).slice(0, 20);
  return { ...filters, [field]: next, cursor: 0 };
}

export function setAnnualBudget(filters, minValue, maxValue, domain) {
  const domainMin = Number(domain?.min);
  const domainMax = Number(domain?.max);
  if (!Number.isFinite(domainMin) || !Number.isFinite(domainMax) || domainMin < 0 || domainMax <= domainMin) return filters;
  const finite = (value, fallback) => Number.isFinite(Number(value)) ? Math.max(domainMin, Math.min(domainMax, Math.round(Number(value)))) : fallback;
  let min = finite(minValue, domainMin);
  let max = finite(maxValue, domainMax);
  if (min > max) [min, max] = [max, min];
  const untouched = min === domainMin && max === domainMax;
  return { ...filters, minAnnualCny: untouched ? null : min, maxAnnualCny: untouched ? null : max, cursor: 0 };
}

export function setSort(filters, sort) {
  return { ...filters, sort: CATALOG_SORTS.includes(sort) ? sort : "recommended", cursor: 0 };
}

export function removeFilter(filters, key, value) {
  if (key === "search") return removeSearchTerm(filters, value);
  if (key === "programType") return setProgramType(filters, "");
  if (key === "budget") return { ...filters, minAnnualCny: null, maxAnnualCny: null, cursor: 0 };
  if (key === "sort") return setSort(filters, "recommended");
  return toggleFilterValue(filters, key, value);
}

export function toUniversityQueryV1(filters) {
  const query = {};
  if (filters.searchTerms.length) query.q = filters.searchTerms.join("|");
  if (filters.provinces.length) query.province = filters.provinces.join("|");
  if (filters.cities.length) query.city = filters.cities.join("|");
  if (filters.programType) query.program_type = filters.programType;
  if (MAJOR_PROGRAM_TYPES.has(filters.programType) && filters.majors.length) query.major = filters.majors.join("|");
  if (LANGUAGE_PROGRAM_TYPES.has(filters.programType) && filters.languages.length) query.language = filters.languages.join("|");
  if (filters.intake.length) query.intake = filters.intake.join("|");
  if (filters.minAnnualCny !== null) query.min_annual_tuition = filters.minAnnualCny;
  if (filters.maxAnnualCny !== null) query.max_annual_tuition = filters.maxAnnualCny;
  if (filters.sort !== "recommended") query.sort = filters.sort;
  query.cursor = filters.cursor;
  query.limit = filters.limit;
  return query;
}
