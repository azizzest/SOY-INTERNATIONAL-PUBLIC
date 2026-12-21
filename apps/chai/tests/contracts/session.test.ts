import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "../../src/api-client/api-client";
import { soyOkDecoder } from "../../src/api-client/decoders";
import { SessionController } from "../../src/platform/session";

const meResponse = {
  user: { id: "synthetic-learner", email: "learner@example.invalid", display_name: "Synthetic Learner", language: "en", hsk_level: "1", verified: true },
  onboarding: { status: "completed", required: false },
  csrf_token: "synthetic-session-csrf",
  renewal_due: false,
};

describe("session controller", () => {
  it("keeps the verified CSRF value in memory for protected writes", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(meResponse))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    let session: SessionController | undefined;
    const api = createApiClient({
      origin: "https://chai.test",
      fetcher,
      csrfTokens: { getSessionBoundToken: async (signal) => session?.getSessionBoundToken(signal) ?? null },
    });
    session = new SessionController(api);

    const refreshed = await session.refresh();
    expect(refreshed).toMatchObject({ ok: true, value: { status: "authenticated", user: { id: "synthetic-learner" } } });
    expect(localStorage.length).toBe(0);
    await api.request("/api/v1/me", { method: "PUT", body: { language: "ru" } }, soyOkDecoder);
    const [, request] = fetcher.mock.calls[1] ?? [];
    expect(new Headers(request?.headers).get("X-CSRF-Token")).toBe("synthetic-session-csrf");
  });

  it("clears in-memory session and CSRF state after logout", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(meResponse))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    let session: SessionController | undefined;
    const api = createApiClient({
      origin: "https://chai.test",
      fetcher,
      csrfTokens: { getSessionBoundToken: async (signal) => session?.getSessionBoundToken(signal) ?? null },
    });
    session = new SessionController(api);
    await session.refresh();
    const result = await session.logout();

    expect(result).toMatchObject({ ok: true });
    expect(session.getSnapshot().status).toBe("anonymous");
    expect(await session.getSessionBoundToken()).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("distinguishes an explicitly disabled API from a session request failure", async () => {
    const disabledApi = createApiClient({
      origin: "https://chai.test",
      fetcher: vi.fn(async () => Response.json({ error: "CHAI_API_NOT_ENABLED" }, { status: 503 })),
      csrfTokens: { getSessionBoundToken: async () => null },
    });
    const disabledSession = new SessionController(disabledApi);
    await disabledSession.refresh();
    expect(disabledSession.getSnapshot()).toMatchObject({ status: "unavailable", error: { code: "CHAI_API_NOT_ENABLED" } });

    const failedApi = createApiClient({
      origin: "https://chai.test",
      fetcher: vi.fn(async () => Response.json({ error: "SOY_TEMPORARILY_UNAVAILABLE" }, { status: 503 })),
      csrfTokens: { getSessionBoundToken: async () => null },
    });
    const failedSession = new SessionController(failedApi);
    await failedSession.refresh();
    expect(failedSession.getSnapshot()).toMatchObject({ status: "error", error: { code: "SOY_TEMPORARILY_UNAVAILABLE" } });
  });
});
