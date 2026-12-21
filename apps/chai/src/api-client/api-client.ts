import type { ApiClient, ApiError, ApiRequestOptions, CsrfTokenProvider, Decoder, HttpMethod, Result } from "../../contracts/core";
import { voidDecoder } from "./decoders";

const SAFE_METHODS = new Set<HttpMethod>(["GET"]);
const PUBLIC_AUTH_POSTS = new Set([
  "/api/v1/auth/register", "/api/v1/auth/login", "/api/v1/auth/resend-verification",
  "/api/v1/auth/request-reset", "/api/v1/auth/reset",
]);

export interface ApiClientConfig {
  readonly csrfTokens: CsrfTokenProvider;
  readonly fetcher?: typeof fetch;
  /** Test seam; production defaults to the browser's current origin. */
  readonly origin?: string;
}
function apiError(status: number, payload: unknown, response: Response): ApiError {
  const body = payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : {};
  const code = typeof body.error === "string" ? body.error : undefined;
  const validationErrors = Array.isArray(body.fields)
    ? body.fields.filter((field): field is string => typeof field === "string")
    : undefined;
  const retryAfterHeader = response.headers.get("retry-after");
  const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : undefined;
  let kind: ApiError["kind"] = "http";
  if (status === 401) kind = "unauthenticated";
  else if (status === 403) kind = "forbidden";
  else if (status === 422 || status === 400) kind = "validation";
  else if (status === 429) kind = "rate_limited";
  else if (status >= 500) kind = "unavailable";
  return { kind, status, code, validationErrors, retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : undefined, requestId: response.headers.get("x-request-id") ?? undefined };
}

export function createApiClient(config: ApiClientConfig): ApiClient {
  const fetcher = config.fetcher ?? globalThis.fetch.bind(globalThis);
  const origin = config.origin ?? (typeof window === "undefined" ? "http://localhost" : window.location.origin);
  const sameOrigin = new URL(origin).origin;

  return {
    async request<T>(path: `/api/v1/${string}`, options: ApiRequestOptions = {}, decoder: Decoder<T> = voidDecoder as Decoder<T>): Promise<Result<T>> {
      const method = options.method ?? "GET";
      const url = new URL(path, sameOrigin);
      if (url.origin !== sameOrigin) return { ok: false, error: { kind: "forbidden", message: "Cross-origin API requests are disabled." } };
      if (options.query) for (const [key, value] of Object.entries(options.query)) if (value !== undefined) url.searchParams.set(key, String(value));

      const headers = new Headers({ Accept: "application/json" });
      const body = options.body === undefined ? undefined : JSON.stringify(options.body);
      if (body !== undefined) headers.set("Content-Type", "application/json");
      if (!SAFE_METHODS.has(method) && !PUBLIC_AUTH_POSTS.has(url.pathname)) {
        const csrf = await config.csrfTokens.getSessionBoundToken(options.signal);
        if (!csrf) return { ok: false, error: { kind: "csrf_unavailable", message: "A current session token is required for this action." } };
        headers.set("X-CSRF-Token", csrf);
      }

      let response: Response;
      try {
        response = await fetcher(url, { method, headers, body, credentials: "include", cache: options.cache ?? "no-store", signal: options.signal });
      } catch (error) {
        const aborted = options.signal?.aborted || (error instanceof DOMException && error.name === "AbortError");
        return { ok: false, error: { kind: aborted ? "aborted" : "network", cause: error } };
      }

      let payload: unknown;
      if (response.status !== 204) {
        try { payload = await response.json(); }
        catch (error) {
          if (response.ok) return { ok: false, error: { kind: "decode", status: response.status, cause: error } };
        }
      }
      if (!response.ok) return { ok: false, error: apiError(response.status, payload, response) };
      try { return { ok: true, value: decoder.decode(payload) }; }
      catch (error) { return { ok: false, error: { kind: "decode", status: response.status, cause: error } }; }
    },
  };
}
