import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "../../src/api-client/api-client";
import type { CsrfTokenProvider } from "../../contracts/core";

function csrf(token: string | null): CsrfTokenProvider {
  return { getSessionBoundToken: vi.fn(async () => token) };
}

describe("SOY API client security boundary", () => {
  it("fails closed before a protected mutation without session CSRF", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const api = createApiClient({ csrfTokens: csrf(null), fetcher, origin: "https://chai.test" });
    const result = await api.request("/api/v1/me", { method: "PUT", body: { language: "ru" } }, { decode: () => undefined });
    expect(result).toMatchObject({ ok: false, error: { kind: "csrf_unavailable" } });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uses cookies, no-store caching, and the session CSRF header without setting Origin", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
    const api = createApiClient({ csrfTokens: csrf("synthetic-csrf"), fetcher, origin: "https://chai.test" });
    await api.request("/api/v1/me", { method: "PUT", body: { language: "ru" } }, { decode: () => undefined });
    const [, init] = fetcher.mock.calls[0] ?? [];
    const headers = new Headers(init?.headers);
    expect(init?.credentials).toBe("include");
    expect(init?.cache).toBe("no-store");
    expect(headers.get("X-CSRF-Token")).toBe("synthetic-csrf");
    expect(headers.has("Origin")).toBe(false);
  });

  it("allows the verified public login route without session CSRF", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
    const provider = csrf(null);
    const api = createApiClient({ csrfTokens: provider, fetcher, origin: "https://chai.test" });
    const result = await api.request("/api/v1/auth/login", { method: "POST", body: { email: "learner@example.invalid", password: "synthetic-password" } }, { decode: () => ({ ok: true }) });
    expect(result.ok).toBe(true);
    expect(provider.getSessionBoundToken).not.toHaveBeenCalled();
  });

  it("normalizes SOY error codes and retry timing", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ error: "rate_limited" }, { status: 429, headers: { "retry-after": "60" } }));
    const api = createApiClient({ csrfTokens: csrf("synthetic-csrf"), fetcher, origin: "https://chai.test" });
    const result = await api.request("/api/v1/me", { method: "GET" }, { decode: () => undefined });
    expect(result).toMatchObject({ ok: false, error: { kind: "rate_limited", code: "rate_limited", retryAfterSeconds: 60 } });
  });
});
