export type CatalogSort = "recommended" | "price_asc" | "price_desc" | "popularity" | "eligibility";
export interface CatalogFilters {
  searchTerms: string[];
  provinces: string[];
  cities: string[];
  programType: string;
  majors: string[];
  languages: string[];
  intake: string[];
  minAnnualCny: number | null;
  maxAnnualCny: number | null;
  sort: CatalogSort;
  cursor: number;
  limit: number;
}
export const PROGRAM_TYPES: readonly string[];
export const MAJOR_PROGRAM_TYPES: ReadonlySet<string>;
export const LANGUAGE_PROGRAM_TYPES: ReadonlySet<string>;
export const CATALOG_SORTS: readonly CatalogSort[];
export function createEmptyFilters(): CatalogFilters;
export function hasActiveFilters(filters: CatalogFilters): boolean;
export function addSearchTerm(filters: CatalogFilters, term: string): CatalogFilters;
export function removeSearchTerm(filters: CatalogFilters, term: string): CatalogFilters;
export function setProgramType(filters: CatalogFilters, programType: string): CatalogFilters;
export function toggleFilterValue(filters: CatalogFilters, field: string, value: string): CatalogFilters;
export function setAnnualBudget(filters: CatalogFilters, minValue: number, maxValue: number, domain: { min: number; max: number }): CatalogFilters;
export function setSort(filters: CatalogFilters, sort: string): CatalogFilters;
export function removeFilter(filters: CatalogFilters, key: string, value: string): CatalogFilters;
export function toUniversityQueryV1(filters: CatalogFilters): Record<string, string | number>;
