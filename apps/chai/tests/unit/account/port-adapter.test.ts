import { describe, expect, it, vi } from "vitest";
import type { AccountPort, ApiClient, ApiRequestOptions, Decoder, Result } from "../../../contracts/core";
import { bindAccountPort } from "../../../src/features/account/port-adapter";

const ok = <T,>(value: T) => ({ ok: true as const, value });

function syntheticApi(payloads: Record<string, unknown>) {
  const calls: Array<{ path: string; options: ApiRequestOptions }> = [];
  const client: ApiClient = {
    async request<T>(path: `/api/v1/${string}`, options: ApiRequestOptions, decoder: Decoder<T>): Promise<Result<T>> {
      calls.push({ path, options });
      try { return ok(decoder.decode(payloads[path])); }
      catch (cause) { return { ok: false, error: { kind: "decode", cause } }; }
    },
  };
  return { client, calls };
}

function syntheticPort(): AccountPort {
  return {
    getSession: vi.fn(async () => ok({ authenticated: false })),
    register: vi.fn(async () => ok(undefined)),
    login: vi.fn(async () => ok({ authenticated: true, userId: "synthetic-user" })),
    logout: vi.fn(async () => ok(undefined)),
    renew: vi.fn(async () => ok({ authenticated: true, userId: "synthetic-user" })),
    getProfile: vi.fn(async () => ok({ id: "synthetic-user", email: "learner@example.test", display_name: "Synthetic learner", language: "tg" as const, hsk_level: "1" as const, verified: true })),
    updateProfile: vi.fn(async () => ok({ ok: true as const })),
    deleteAccount: vi.fn(async () => ok(undefined)),
  };
}

describe("account port adapter", () => {
  it("forwards registration, login, profile updates and logout through the CORE port", async () => {
    const port = syntheticPort();
    const bound = bindAccountPort(port);
    const registration = {
      email: "learner@example.test", password: "synthetic-password-123",
      ageConfirmed: true as const, termsAccepted: true as const, privacyAcknowledged: true as const,
      termsVersion: "terms-test-v1", privacyVersion: "privacy-test-v1",
    };
    const login = { email: registration.email, password: registration.password };
    const profile = { display_name: "Synthetic nickname", language: "tg" as const };

    await bound.account.register(registration);
    await bound.account.login(login);
    expect(await bound.account.getProfile()).toEqual(ok({
      id: "synthetic-user", email: "learner@example.test", display_name: "Synthetic learner",
      language: "tg", hsk_level: "1", verified: true,
    }));
    await bound.account.updateProfile(profile);
    await bound.extensions.logout();

    expect(port.register).toHaveBeenCalledWith(registration);
    expect(port.login).toHaveBeenCalledWith(login);
    expect(port.updateProfile).toHaveBeenCalledWith(profile);
    expect(port.logout).toHaveBeenCalledOnce();
  });

  it("forwards deletion with the verified owner confirmation fields intact", async () => {
    const port = syntheticPort();
    const bound = bindAccountPort(port);
    const input = { password: "synthetic-current-password", confirmEmail: "learner@example.test", confirmation: "DELETE" as const };

    await bound.extensions.deleteAccount?.(input);

    expect(port.deleteAccount).toHaveBeenCalledWith(input);
  });

  it("uses only the verified SOY recovery routes and sends their exact DTOs", async () => {
    const port = syntheticPort();
    const { client, calls } = syntheticApi({
      "/api/v1/auth/request-reset": { ok: true },
      "/api/v1/auth/reset": { ok: true },
    });
    const bound = bindAccountPort(port, client);

    expect((await bound.extensions.requestPasswordRecovery?.("learner@example.test"))?.ok).toBe(true);
    expect((await bound.extensions.resetPassword?.("synthetic-token", "synthetic-reset-password", "synthetic-reset-password"))?.ok).toBe(true);
    expect(calls).toEqual([
      { path: "/api/v1/auth/request-reset", options: { method: "POST", body: { email: "learner@example.test" }, csrf: "required" } },
      { path: "/api/v1/auth/reset", options: { method: "POST", body: { token: "synthetic-token", password: "synthetic-reset-password", confirmation: "synthetic-reset-password" }, csrf: "required" } },
    ]);
  });

  it("decodes the verified streak DTO and rejects malformed service data", async () => {
    const port = syntheticPort();
    const { client, calls } = syntheticApi({
      "/api/v1/me/streak": { current: 3, longest: 6, timezone: "Asia/Dushanbe", last_day: "2026-12-04" },
    });
    const bound = bindAccountPort(port, client);
    expect(await bound.extensions.loadStreak?.()).toEqual(ok({ current: 3, longest: 6, timezone: "Asia/Dushanbe", last_day: "2026-12-04" }));
    expect(calls).toEqual([{ path: "/api/v1/me/streak", options: {} }]);

    const malformed = syntheticApi({ "/api/v1/me/streak": { current: "3", longest: -1, timezone: "", last_day: "yesterday" } });
    const rejected = await bindAccountPort(port, malformed.client).extensions.loadStreak?.();
    expect(rejected?.ok).toBe(false);
    if (rejected && !rejected.ok) expect(rejected.error.kind).toBe("decode");
  });
});
