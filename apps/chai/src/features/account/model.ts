export type AccountLocale = "en" | "ru" | "tg";
export type AccountTheme = "system" | "light" | "dark";
export type AccountArea = "account" | "preferences";

export interface RegistrationIntent {
  email: string; password: string; displayName?: string; ageConfirmed: boolean;
  termsAccepted: boolean; privacyAcknowledged: boolean; termsVersion: string; privacyVersion: string;
}
export type RegistrationIssue = "email_required" | "email_invalid" | "display_name_too_long" | "password_too_short" | "age_required" | "terms_required" | "privacy_required" | "legal_version_missing";

/** Client-side checks improve form feedback; the Worker remains authoritative. */
export function validateRegistration(input: RegistrationIntent): RegistrationIssue[] {
  const issues: RegistrationIssue[] = [];
  if (!input.email.trim()) issues.push("email_required");
  else if (input.email.trim().length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) issues.push("email_invalid");
  if ((input.displayName ?? "").trim().length > 120) issues.push("display_name_too_long");
  if (input.password.length < 12) issues.push("password_too_short");
  if (!input.ageConfirmed) issues.push("age_required");
  if (!input.termsAccepted) issues.push("terms_required");
  if (!input.privacyAcknowledged) issues.push("privacy_required");
  if (!input.termsVersion.trim() || !input.privacyVersion.trim()) issues.push("legal_version_missing");
  return issues;
}
export function registrationPayload(input: RegistrationIntent) {
  const issues = validateRegistration(input);
  if (issues.length) return { ok: false as const, issues };
  return { ok: true as const, value: {
    email: input.email.trim(), password: input.password,
    ...(input.displayName?.trim() ? { displayName: input.displayName.trim() } : {}),
    ageConfirmed: true as const, termsAccepted: true as const, privacyAcknowledged: true as const,
    termsVersion: input.termsVersion, privacyVersion: input.privacyVersion,
  } };
}
export function accountNickname(displayName: string): string { return displayName; }
export function accountAreaForPath(path: string): AccountArea {
  return path === "/settings" || path.startsWith("/settings/") ? "preferences" : "account";
}
export interface Preferences { locale: AccountLocale; theme: AccountTheme }
const PREFERENCES_KEY = "chai.preferences.v1";
/** Stores only non-sensitive display preferences. Never store session/CSRF data here. */
export function readPreferences(storage: Pick<Storage, "getItem">): Preferences {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(PREFERENCES_KEY) ?? "null");
    if (parsed && typeof parsed === "object") {
      const value = parsed as Record<string, unknown>;
      return { locale: value.locale === "ru" || value.locale === "tg" ? value.locale : "en", theme: value.theme === "light" || value.theme === "dark" ? value.theme : "system" };
    }
  } catch { /* malformed local preference falls back safely */ }
  return { locale: "en", theme: "system" };
}
export function writePreferences(storage: Pick<Storage, "setItem">, value: Preferences): void {
  storage.setItem(PREFERENCES_KEY, JSON.stringify(value));
}
export function friendlyAuthFailure(): string {
  return "We could not complete that request. Check your details and try again.";
}

/** Email-producing Worker actions stay unavailable without an approved CHAI mail setup. */
export function canUseEmailDelivery(gate: "disabled" | "approved-chai" | undefined): boolean {
  return gate === "approved-chai";
}
