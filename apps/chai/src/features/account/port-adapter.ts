import type { AccountPort, ApiClient, Decoder, Result } from "../../../contracts/core";
import type { AccountApi, AccountExtension } from "./AccountActions";

export interface AccountStreak {
  current: number;
  longest: number;
  timezone: string;
  last_day: string | null;
}

export interface BoundAccountPorts {
  account: AccountApi;
  extensions: AccountExtension;
}

const okResponse: Decoder<{ ok: true }> = {
  decode(input) {
    if (!input || typeof input !== "object" || Array.isArray(input) || (input as { ok?: unknown }).ok !== true) {
      throw new TypeError("Invalid SOY account response");
    }
    return { ok: true };
  },
};

const streakResponse: Decoder<AccountStreak> = {
  decode(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Invalid SOY streak response");
    const value = input as Record<string, unknown>;
    if (!Number.isSafeInteger(value.current) || Number(value.current) < 0 ||
        !Number.isSafeInteger(value.longest) || Number(value.longest) < 0 ||
        typeof value.timezone !== "string" || value.timezone.length === 0 ||
        !(value.last_day === null || (typeof value.last_day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.last_day)))) {
      throw new TypeError("Invalid SOY streak response");
    }
    return { current: Number(value.current), longest: Number(value.longest), timezone: value.timezone, last_day: value.last_day as string | null };
  },
};

function asVoid<T>(result: Result<T>): Result<void> {
  return result.ok ? { ok: true, value: undefined } : result;
}

/** Bind account UI actions to CORE's verified Worker-backed port. */
export function bindAccountPort(port: AccountPort, api?: ApiClient): BoundAccountPorts {
  const extensions: AccountExtension = {
    deleteAccount: (input) => port.deleteAccount(input),
    logout: () => port.logout(),
  };
  if (api) {
    extensions.requestPasswordRecovery = async (email) => asVoid(await api.request(
      "/api/v1/auth/request-reset", { method: "POST", body: { email }, csrf: "required" }, okResponse,
    ));
    extensions.resetPassword = async (token, password, confirmation) => asVoid(await api.request(
      "/api/v1/auth/reset", { method: "POST", body: { token, password, confirmation }, csrf: "required" }, okResponse,
    ));
    extensions.loadStreak = () => api.request("/api/v1/me/streak", {}, streakResponse);
  }
  return {
    account: {
      register: (input) => port.register(input),
      login: (input) => port.login(input),
      getProfile: () => port.getProfile(),
      updateProfile: (input) => port.updateProfile(input),
    },
    extensions,
  };
}
