import type { AccountSession, ApiError, JsonValue, Result, UniversityId } from "../../../contracts/core";

/** Legacy compatibility adapter retained for the earlier synthetic service tests. */
export interface UniversitySearch { readonly query?: string; readonly country?: string; readonly page?: number; readonly pageSize?: number }
export interface UniversityInquiry { readonly universityId: UniversityId; readonly programId?: string; readonly message?: string }
export interface LegacyUniversitiesPort {
  search(input: UniversitySearch, signal?: AbortSignal): Promise<Result<readonly JsonValue[]>>;
  listFavorites(signal?: AbortSignal): Promise<Result<readonly UniversityId[]>>;
  addFavorite(id: UniversityId, signal?: AbortSignal): Promise<Result<void>>;
  removeFavorite(id: UniversityId, signal?: AbortSignal): Promise<Result<void>>;
  submitInquiry(input: UniversityInquiry, signal?: AbortSignal): Promise<Result<{ readonly id: string }>>;
}

export interface UniversityProgram {
  readonly id: string;
  readonly name: string;
  readonly degree?: string;
  readonly duration?: string;
}

/** A display-safe catalog projection without private partner or applicant fields. */
export interface UniversityRecord {
  readonly id: UniversityId;
  readonly name: string;
  readonly country: string;
  readonly city?: string;
  readonly programs: readonly UniversityProgram[];
}

/** CORE supplies this codec after verifying the exact SOY wire shape. */
export interface UniversityCatalogDecoder {
  decode(rows: readonly JsonValue[]): readonly UniversityRecord[];
}

export interface UniversityService {
  search(input: UniversitySearch, signal?: AbortSignal): Promise<Result<readonly UniversityRecord[]>>;
  listFavorites(signal?: AbortSignal): Promise<Result<readonly UniversityId[]>>;
  setFavorite(id: UniversityId, favorite: boolean, signal?: AbortSignal): Promise<Result<void>>;
  submitInquiry(input: UniversityInquiry, signal?: AbortSignal): Promise<Result<{ readonly id: string }>>;
}

const QUERY_LIMIT = 120;
const PAGE_SIZE_LIMIT = 50;
const INQUIRY_MESSAGE_LIMIT = 500;

function validation(message: string): Result<never> {
  const error: ApiError = { kind: "validation", message };
  return { ok: false, error };
}

function cleanSearch(input: UniversitySearch): UniversitySearch | null {
  const query = input.query?.trim();
  const country = input.country?.trim();
  if (query && query.length > QUERY_LIMIT) return null;
  if (country && country.length > 100) return null;
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 20;
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000) return null;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > PAGE_SIZE_LIMIT) return null;
  return { query: query || undefined, country: country || undefined, page, pageSize };
}

/** Worker authorization remains authoritative; the session is a UI hint only. */
export function createUniversityService(
  port: LegacyUniversitiesPort,
  decoder: UniversityCatalogDecoder,
  getSession: (signal?: AbortSignal) => Promise<Result<AccountSession>>,
): UniversityService {
  const inFlightInquiryKeys = new Set<string>();

  return {
    async search(input, signal) {
      const bounded = cleanSearch(input);
      if (!bounded) return validation("Search filters are outside the allowed range.");
      const result = await port.search(bounded, signal);
      if (!result.ok) return result;
      try {
        return { ok: true, value: decoder.decode(result.value) };
      } catch {
        return { ok: false, error: { kind: "decode", message: "University results could not be read." } };
      }
    },

    async listFavorites(signal) {
      const session = await getSession(signal);
      if (!session.ok) return session;
      if (!session.value.authenticated) return { ok: false, error: { kind: "unauthenticated" } };
      return port.listFavorites(signal);
    },

    async setFavorite(id, favorite, signal) {
      const session = await getSession(signal);
      if (!session.ok) return session;
      if (!session.value.authenticated) return { ok: false, error: { kind: "unauthenticated" } };
      return favorite ? port.addFavorite(id, signal) : port.removeFavorite(id, signal);
    },

    async submitInquiry(input, signal) {
      const session = await getSession(signal);
      if (!session.ok) return session;
      if (!session.value.authenticated) return { ok: false, error: { kind: "unauthenticated" } };
      if (!input.universityId || (input.programId !== undefined && !input.programId.trim())) {
        return validation("Choose a university and a valid program.");
      }
      const message = input.message?.trim();
      if (message && message.length > INQUIRY_MESSAGE_LIMIT) {
        return validation(`Message must be ${INQUIRY_MESSAGE_LIMIT} characters or fewer.`);
      }
      const safeInput: UniversityInquiry = {
        universityId: input.universityId,
        ...(input.programId ? { programId: input.programId.trim() } : {}),
        ...(message ? { message } : {}),
      };
      const key = `${safeInput.universityId}\u0000${safeInput.programId ?? ""}\u0000${safeInput.message ?? ""}`;
      if (inFlightInquiryKeys.has(key)) return validation("This inquiry is already being sent.");
      inFlightInquiryKeys.add(key);
      try {
        return await port.submitInquiry(safeInput, signal);
      } finally {
        inFlightInquiryKeys.delete(key);
      }
    },
  };
}

export const UNIVERSITY_LIMITS = {
  queryCharacters: QUERY_LIMIT,
  pageSize: PAGE_SIZE_LIMIT,
  inquiryCharacters: INQUIRY_MESSAGE_LIMIT,
} as const;
