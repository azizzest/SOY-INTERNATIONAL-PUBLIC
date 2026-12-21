import { decodePublicSnapshot, snapshotPage } from "./public-snapshot.mjs";
import type { ApiClient, ApiError, Decoder, JsonValue, Result } from "../../../contracts/core";
import type { CatalogFilters } from "./catalog-model.mjs";
import { decodeAcademicProfileDelete, decodeAcademicProfileEnvelope, decodeEligibilityResult, type AcademicProfileEnvelopeV1, type AcademicProfileV1, type EligibilityResultV1 } from "./academic-profile.mjs";
import { toUniversityQueryV1 } from "./catalog-model.mjs";
import {
  decodeUniversityApplicationsV1,
  decodeUniversityCatalogV1,
  decodeUniversityFavoritesV1,
} from "./schema.mjs";
import type {
  UniversityApplicationV1,
  UniversityCatalogV1,
  UniversityFavoriteV1,
} from "./schema.mjs";

export interface UniversityInquiryV1 {
  readonly public_id: string;
  readonly program_ref: string;
  readonly message?: string;
}

export interface UniversityApiV1 {
  search(filters: CatalogFilters, signal?: AbortSignal): Promise<Result<UniversityCatalogV1>>;
  listFavorites(signal?: AbortSignal): Promise<Result<readonly UniversityFavoriteV1[]>>;
  setFavorite(publicId: string, programRef: string, favorite: boolean, signal?: AbortSignal): Promise<Result<void>>;
  listApplications(signal?: AbortSignal): Promise<Result<readonly UniversityApplicationV1[]>>;
  submitInquiry(input: UniversityInquiryV1, signal?: AbortSignal): Promise<Result<UniversityApplicationV1>>;
  getAcademicProfile(signal?: AbortSignal): Promise<Result<AcademicProfileEnvelopeV1>>;
  saveAcademicProfile(profile: AcademicProfileV1, expectedRevision: number, signal?: AbortSignal): Promise<Result<AcademicProfileEnvelopeV1>>;
  deleteAcademicProfile(expectedRevision: number, signal?: AbortSignal): Promise<Result<{ readonly ok: true; readonly revision: 0 }>>;
  checkEligibility(publicId: string, programRef: string, candidate: Record<string, unknown>, signal?: AbortSignal): Promise<Result<EligibilityResultV1>>;
}

const valueDecoder = <T>(decode: (input: unknown) => T): Decoder<T> => ({ decode });
const voidDecoder: Decoder<void> = { decode: () => undefined };
const applicationDecoder: Decoder<UniversityApplicationV1> = {
  decode(input) {
    const payload = input && typeof input === "object" ? input as Record<string, unknown> : {};
    const application = payload.application && typeof payload.application === "object" ? payload.application as Record<string, unknown> : {};
    if (payload.ok !== true || typeof application.id !== "string" || typeof application.public_id !== "string" || typeof application.status !== "string" || typeof application.created_at !== "string") {
      throw new TypeError("Invalid university application response");
    }
    return {
      id: application.id,
      public_id: application.public_id,
      program_ref: typeof application.program_ref === "string" ? application.program_ref : null,
      status: application.status,
      created_at: application.created_at,
    };
  },
};

const INQUIRY_LIMIT = 500;
function invalid(message: string): Result<never> {
  const error: ApiError = { kind: "validation", message };
  return { ok: false, error };
}

/**
 * University API contract v1. Query names and payload decoders are feature-owned
 * until CORE promotes the verified university DTOs into the shared contract.
 */
export function createUniversityApiV1(client: ApiClient): UniversityApiV1 {
  return {
    async search(filters, signal) {
      // Opt in only when the complete, reviewed public package is deployed.
      if (import.meta.env.VITE_PUBLIC_UNIVERSITY_SNAPSHOT === "true") {
        try {
          const response = await fetch("/api/v1/public-catalogue/v1", {signal, credentials:"omit"});
          if (response.ok) {
            const page = snapshotPage(decodePublicSnapshot(await response.json()), filters);
            if (page) return {ok: true, value: page};
          }
        } catch (error) {
          if (signal?.aborted) throw error;
          // Missing or invalid package falls back to the authenticated API contract.
        }
      }
      return client.request<UniversityCatalogV1>(
        "/api/v1/universities",
        { query: toUniversityQueryV1(filters), signal, cache: "no-store" },
        valueDecoder(decodeUniversityCatalogV1),
      );
    },

    async listFavorites(signal) {
      const result = await client.request<{ favorites: readonly UniversityFavoriteV1[] }>(
        "/api/v1/university-favorites",
        { signal, cache: "no-store" },
        { decode: (input) => ({ favorites: decodeUniversityFavoritesV1(input) }) },
      );
      return result.ok ? { ok: true, value: result.value.favorites } : result;
    },

    setFavorite(publicId, programRef, favorite, signal) {
      if (!publicId.trim() || !programRef.trim()) return Promise.resolve(invalid("Choose a valid program first."));
      return client.request<void>(
        "/api/v1/university-favorites",
        {
          method: favorite ? "POST" : "DELETE",
          body: { public_id: publicId, program_ref: programRef } as JsonValue,
          signal,
          csrf: "required",
          cache: "no-store",
        },
        voidDecoder,
      );
    },

    async listApplications(signal) {
      const result = await client.request<{ applications: readonly UniversityApplicationV1[] }>(
        "/api/v1/university-applications",
        { signal, cache: "no-store" },
        { decode: (input) => ({ applications: decodeUniversityApplicationsV1(input) }) },
      );
      return result.ok ? { ok: true, value: result.value.applications } : result;
    },

    getAcademicProfile(signal) {
      return client.request<AcademicProfileEnvelopeV1>(
        "/api/v1/me/academic-profile",
        { signal, cache: "no-store" },
        { decode: decodeAcademicProfileEnvelope },
      );
    },

    saveAcademicProfile(profile, expectedRevision, signal) {
      return client.request<AcademicProfileEnvelopeV1>(
        "/api/v1/me/academic-profile",
        { method: "PUT", body: { profile, expected_revision: expectedRevision } as unknown as JsonValue, signal, csrf: "required", cache: "no-store" },
        { decode: decodeAcademicProfileEnvelope },
      );
    },

    deleteAcademicProfile(expectedRevision, signal) {
      return client.request<{ readonly ok: true; readonly revision: 0 }>(
        "/api/v1/me/academic-profile",
        { method: "DELETE", body: { expected_revision: expectedRevision }, signal, csrf: "required", cache: "no-store" },
        { decode: decodeAcademicProfileDelete },
      );
    },

    checkEligibility(publicId, programRef, candidate, signal) {
      if (!publicId.trim() || !programRef.trim()) return Promise.resolve(invalid("Choose a published university program first."));
      return client.request<EligibilityResultV1>(
        "/api/v1/universities/eligibility",
        { method: "POST", body: { public_id: publicId, program_ref: programRef, candidate } as JsonValue, signal, csrf: "required", cache: "no-store" },
        { decode: decodeEligibilityResult },
      );
    },

    async submitInquiry(input, signal) {
      const message = input.message?.trim();
      if (!input.public_id.trim() || !input.program_ref.trim()) return invalid("Choose a university and program.");
      if (message && message.length > INQUIRY_LIMIT) return invalid(`Message must be ${INQUIRY_LIMIT} characters or fewer.`);
      return client.request<UniversityApplicationV1>(
        "/api/v1/university-applications",
        {
          method: "POST",
          body: {
            public_id: input.public_id,
            program_ref: input.program_ref,
            ...(message ? { message } : {}),
          } as JsonValue,
          signal,
          csrf: "required",
          cache: "no-store",
        },
        applicationDecoder,
      );
    },
  };
}

export const UNIVERSITY_TELEGRAM_INTEGRATION_ENABLED = false;
export const UNIVERSITY_INQUIRY_MESSAGE_LIMIT = INQUIRY_LIMIT;
