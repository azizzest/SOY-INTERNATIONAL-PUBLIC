import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "../../src/api-client/api-client";
import { soyOkDecoder } from "../../src/api-client/decoders";
import { SessionController } from "../../src/platform/session";

const okDecoder = soyOkDecoder;

describe("application API security boundary", () => {
  it("blocks protected writes before network access when session CSRF is absent", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const api = createApiClient({ origin: "https://chai.test", fetcher, csrfTokens: { getSessionBoundToken: async () => null } });
    await expect(api.request("/api/v1/me", { method: "PUT", body: { language: "ru" } }, okDecoder)).resolves.toMatchObject({ ok: false, error: { kind: "csrf_unavailable" } });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects cross-origin API destinations before fetch", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const api = createApiClient({ origin: "https://chai.test", fetcher, csrfTokens: { getSessionBoundToken: async () => "session-csrf" } });
    await expect(api.request("https://attacker.test/api/v1/me" as `/api/v1/${string}`, {}, okDecoder)).resolves.toMatchObject({ ok: false, error: { kind: "forbidden" } });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sends protected requests with cookies, no-store, and session CSRF without a caller-set Origin", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
    const api = createApiClient({ origin: "https://chai.test", fetcher, csrfTokens: { getSessionBoundToken: async () => "session-csrf" } });
    await api.request("/api/v1/me", { method: "PUT", body: { language: "ru" } }, okDecoder);
    const [, request] = fetcher.mock.calls[0] ?? [];
    expect(request?.credentials).toBe("include");
    expect(request?.cache).toBe("no-store");
    expect(new Headers(request?.headers).get("X-CSRF-Token")).toBe("session-csrf");
    expect(new Headers(request?.headers).has("Origin")).toBe(false);
  });

  it("keeps CSRF in memory and clears it on logout", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ user: { id: "s1", email: "s@example.test", display_name: "Synthetic", language: "en", hsk_level: "1", verified: true }, onboarding: { status: "complete", required: false }, csrf_token: "opaque-synthetic-csrf", renewal_due: false }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    let session: SessionController | undefined;
    const api = createApiClient({ origin: "https://chai.test", fetcher, csrfTokens: { getSessionBoundToken: async () => session?.getSessionBoundToken() ?? null } });
    session = new SessionController(api);
    await session.refresh();
    expect(await session.getSessionBoundToken()).toBe("opaque-synthetic-csrf");
    expect(localStorage.length).toBe(0);
    await session.logout();
    expect(await session.getSessionBoundToken()).toBeNull();
  });
});
