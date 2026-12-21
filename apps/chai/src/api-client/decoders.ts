import type { Decoder } from "../../contracts/core";
import type { SoyLoginResponse, SoyMeResponse, SoyOkResponse, SoyRegisterResponse, SoyRenewResponse } from "../../contracts/soy-v1";

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Expected an object response");
  return value as Record<string, unknown>;
}

export const voidDecoder: Decoder<void> = { decode: () => undefined };

export const soyLoginDecoder: Decoder<SoyLoginResponse> = {
  decode(value) {
    const data = record(value);
    if (data.ok !== true || typeof data.verified !== "boolean" || typeof data.onboarding_required !== "boolean" || typeof data.csrf_token !== "string" || typeof data.user_id !== "string") throw new TypeError("Invalid SOY login response");
    return data as unknown as SoyLoginResponse;
  },
};

export const soyMeDecoder: Decoder<SoyMeResponse> = {
  decode(value) {
    const data = record(value);
    const user = record(data.user);
    const onboarding = record(data.onboarding);
    if (
      typeof user.id !== "string" || typeof user.email !== "string" || typeof user.display_name !== "string" ||
      !["en", "ru", "tg"].includes(String(user.language)) || !["1", "2", "3", "4"].includes(String(user.hsk_level)) ||
      typeof user.verified !== "boolean" || typeof onboarding.status !== "string" || typeof onboarding.required !== "boolean" ||
      typeof data.csrf_token !== "string" || typeof data.renewal_due !== "boolean"
    ) throw new TypeError("Invalid SOY session response");
    return data as unknown as SoyMeResponse;
  },
};

export const soyOkDecoder: Decoder<SoyOkResponse> = {
  decode(value) {
    if (record(value).ok !== true) throw new TypeError("Expected { ok: true }");
    return { ok: true };
  },
};

export const soyRegisterDecoder: Decoder<SoyRegisterResponse> = {
  decode(value) {
    const data = record(value);
    if (data.ok !== true || data.verification_required !== true) throw new TypeError("Invalid SOY registration response");
    return data as unknown as SoyRegisterResponse;
  },
};

export const soyRenewDecoder: Decoder<SoyRenewResponse> = {
  decode(value) {
    const data = record(value);
    if (typeof data.renewed !== "boolean") throw new TypeError("Invalid SOY renewal response");
    return data as unknown as SoyRenewResponse;
  },
};
