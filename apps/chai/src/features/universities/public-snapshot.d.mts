import type { UniversityCatalogV1 } from "./schema.mjs";
import type { CatalogFilters } from "./catalog-model.mjs";
export function decodePublicSnapshot(input: unknown): UniversityCatalogV1;
export function snapshotPage(catalog: UniversityCatalogV1, filters: CatalogFilters): UniversityCatalogV1 | null;
