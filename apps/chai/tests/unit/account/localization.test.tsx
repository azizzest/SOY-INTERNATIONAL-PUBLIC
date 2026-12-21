import React from "react";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccountActionsProps } from "../../../src/features/account/AccountActions";
import {
  AboutPage, AccountNavigation, AchievementsPanel, LegalPage, LoginForm,
  PasswordRecoveryForm, PreferencesForm, ProfileForm, RegistrationForm,
  SecurityForm, SignOutButton, SupportPage,
} from "../../../src/features/account/AccountActions";
import { ACCOUNT_MESSAGES, ACCOUNT_MESSAGE_KEYS, ACCOUNT_TRANSLATIONS } from "../../../src/features/account/messages";
import { i18n, missingTranslationKeys } from "../../../src/platform/locale";
import type { AccountLocale } from "../../../src/features/account/model";

const success = <T,>(value: T) => ({ ok: true as const, value });
const failure = { ok: false as const, error: { kind: "unauthenticated" as const } };
it("registers a complete account namespace with CORE and never relies on fallback copy", () => {
  expect(missingTranslationKeys(ACCOUNT_TRANSLATIONS)).toEqual([]);
  for (const locale of ["en", "ru", "tg"] as const) {
    expect(i18n.getResourceBundle(locale, "account")).toEqual(ACCOUNT_TRANSLATIONS[locale]);
  }
});
function props(locale: AccountLocale): AccountActionsProps {
  return {
    locale,
    legal: { terms: "synthetic-terms-v1", privacy: "synthetic-privacy-v1", termsUrl: "/terms", privacyUrl: "/privacy" },
    preferences: { locale, theme: "system" },
    gates: { passwordRecovery: false, accountDeletion: false, streak: false },
    emailDeliveryGate: "disabled",
    account: {
      register: vi.fn(async () => success(undefined)),
      login: vi.fn(async () => failure),
      getProfile: vi.fn(async () => success({ id: "synthetic-user", email: "learner@example.test", display_name: "Synthetic learner", language: locale, hsk_level: "1" as const, verified: true })),
      updateProfile: vi.fn(async () => success({ ok: true as const })),
    },
    extensions: {
      requestPasswordRecovery: vi.fn(async () => success(undefined)),
      resetPassword: vi.fn(async () => success(undefined)),
      deleteAccount: vi.fn(async () => success(undefined)),
      loadStreak: vi.fn(async () => success({ current: 3, longest: 6, timezone: "UTC", last_day: "2026-12-04" })),
      logout: vi.fn(async () => success(undefined)),
    },
    onPreferencesChange: vi.fn(),
    onNavigate: vi.fn(),
  };
}

afterEach(() => cleanup());

describe.each(["en", "ru", "tg"] as const)("account localization: %s", (locale) => {
  const t = ACCOUNT_MESSAGES[locale];
  it("has a non-empty translation for every declared account message", () => {
    expect(Object.keys(t).sort()).toEqual([...ACCOUNT_MESSAGE_KEYS].sort());
    for (const key of ACCOUNT_MESSAGE_KEYS) {
      const value = t[key];
      const english = ACCOUNT_MESSAGES.en[key];
      if (typeof value === "string") {
        expect(value.trim(), String(key)).not.toBe("");
        if (locale !== "en") expect(value, `untranslated ${String(key)}`).not.toBe(english);
      } else {
        for (const [issue, message] of Object.entries(value)) {
          expect(message.trim(), `${String(key)}.${issue}`).not.toBe("");
          if (locale !== "en") expect(message, `untranslated ${String(key)}.${issue}`).not.toBe((english as Record<string, string>)[issue]);
        }
      }
    }
  });

  it("renders every account route with localized headings, controls and accessible names", async () => {
    const p = props(locale);
    const nav = render(<AccountNavigation locale={locale} onNavigate={p.onNavigate} />);
    expect(screen.getByRole("navigation", { name: t.primaryNavigation })).toBeTruthy();
    expect(screen.getByRole("button", { name: t.preferences })).toBeTruthy();
    nav.unmount();

    const register = render(<RegistrationForm {...p} />);
    expect(screen.getByRole("form", { name: t.register })).toBeTruthy();
    expect(screen.getByLabelText(t.email)).toBeTruthy();
    expect(screen.getByLabelText(t.age)).toBeTruthy();
    expect(screen.getByRole("note")).toHaveTextContent(t.emailGateClosed);
    register.unmount();

    const login = render(<LoginForm {...p} />);
    expect(screen.getByRole("form", { name: t.login })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(t.email), { target: { value: "synthetic@example.test" } });
    fireEvent.change(screen.getByLabelText(t.password), { target: { value: "synthetic-password" } });
    fireEvent.click(screen.getByRole("button", { name: t.login }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(t.requestFailed));
    login.unmount();

    const recovery = render(<PasswordRecoveryForm {...p} />);
    expect(screen.getByRole("form", { name: t.recovery })).toBeTruthy();
    expect(screen.getByRole("button", { name: t.recovery })).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent(t.integrationUnavailable);
    recovery.unmount();

    const profile = render(<ProfileForm {...p} />);
    expect(await screen.findByRole("heading", { name: t.profile })).toBeTruthy();
    expect(screen.getByLabelText(t.nickname)).toBeTruthy();
    expect(screen.getByLabelText(t.language)).toBeTruthy();
    profile.unmount();

    const security = render(<SecurityForm {...p} />);
    expect(screen.getByRole("heading", { name: t.security })).toBeTruthy();
    expect(screen.getByText(t.integrationUnavailable)).toBeTruthy();
    expect(p.extensions.deleteAccount).not.toHaveBeenCalled();
    security.unmount();

    const achievements = render(<AchievementsPanel {...p} />);
    expect(screen.getByRole("heading", { name: t.achievements })).toBeTruthy();
    expect(screen.getByText(t.streakUnavailable)).toBeTruthy();
    expect(screen.getByText(t.achievementsUnavailable)).toBeTruthy();
    expect(p.extensions.loadStreak).not.toHaveBeenCalled();
    achievements.unmount();

    const settings = render(<PreferencesForm {...p} />);
    expect(screen.getByRole("heading", { name: t.preferences })).toBeTruthy();
    expect(screen.getByLabelText(t.theme)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: t.save }));
    expect(await screen.findByRole("status")).toHaveTextContent(t.saved);
    settings.unmount();

    render(<AboutPage locale={locale} />);
    expect(screen.getByRole("heading", { name: t.about })).toBeTruthy();
    cleanup();
    render(<LegalPage locale={locale} legal={p.legal} />);
    expect(screen.getByRole("heading", { name: t.legal })).toBeTruthy();
    expect(screen.getByRole("link", { name: new RegExp(t.termsTitle) })).toBeTruthy();
    cleanup();
    render(<SupportPage locale={locale} />);
    expect(screen.getByRole("heading", { name: t.support })).toBeTruthy();
    expect(screen.getByText(t.supportUnavailable)).toBeTruthy();
    cleanup();
    render(<SignOutButton locale={locale} extensions={p.extensions} onNavigate={p.onNavigate} />);
    fireEvent.click(screen.getByRole("button", { name: t.signOut }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(t.signOutSuccess));
  });

  it("localizes registration validation feedback and generic auth failures", async () => {
    const p = props(locale);
    p.legal = { ...p.legal, terms: "", privacy: "" };
    render(<RegistrationForm {...p} />);
    fireEvent.submit(screen.getByRole("form", { name: t.register }));
    for (const key of ["email_required", "password_too_short", "age_required", "terms_required", "privacy_required"] as const)
      expect(await screen.findByText(t.registrationIssues[key])).toBeTruthy();
    fireEvent.change(screen.getByLabelText(t.email), { target: { value: "invalid" } });
    fireEvent.change(screen.getByLabelText(t.nickname), { target: { value: "x".repeat(121) } });
    fireEvent.submit(screen.getByRole("form", { name: t.register }));
    expect(await screen.findByText(t.registrationIssues.email_invalid)).toBeTruthy();
    expect(await screen.findByText(t.registrationIssues.display_name_too_long)).toBeTruthy();
  });


  it("navigates after successful login and localizes the success notice", async () => {
    const p = props(locale);
    vi.mocked(p.account.login).mockResolvedValue(success({ authenticated: true }));
    render(<LoginForm {...p} />);
    fireEvent.change(screen.getByLabelText(t.email), { target: { value: "learner@example.test" } });
    fireEvent.change(screen.getByLabelText(t.password), { target: { value: "synthetic-password" } });
    fireEvent.click(screen.getByRole("button", { name: t.login }));
    await waitFor(() => expect(p.onNavigate).toHaveBeenCalledWith("/account/profile"));
    expect(await screen.findByRole("status")).toHaveTextContent(t.loginSuccess);
  });

  it("sends recovery requests only through the approved synthetic mail gate", async () => {
    const p = props(locale);
    p.gates.passwordRecovery = true;
    p.emailDeliveryGate = "approved-chai";
    render(<PasswordRecoveryForm {...p} />);
    fireEvent.change(screen.getByLabelText(t.email), { target: { value: "learner@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: t.recovery }));
    await waitFor(() => expect(p.extensions.requestPasswordRecovery).toHaveBeenCalledWith("learner@example.test"));
    expect(await screen.findByRole("status")).toHaveTextContent(t.recoverySent);
  });

  it("localizes registration and profile success states with synthetic adapters", async () => {
    const p = props(locale);
    p.emailDeliveryGate = "approved-chai";
    const registration = render(<RegistrationForm {...p} />);
    fireEvent.change(screen.getByLabelText(t.email), { target: { value: "learner@example.test" } });
    fireEvent.change(screen.getByLabelText(t.password), { target: { value: "synthetic-password-123" } });
    fireEvent.click(screen.getByLabelText(t.age));
    fireEvent.click(screen.getByLabelText(t.terms));
    fireEvent.click(screen.getByLabelText(t.privacy));
    fireEvent.submit(screen.getByRole("form", { name: t.register }));
    await waitFor(() => expect(p.account.register).toHaveBeenCalledWith({
      email: "learner@example.test", password: "synthetic-password-123", ageConfirmed: true,
      termsAccepted: true, privacyAcknowledged: true, termsVersion: p.legal.terms, privacyVersion: p.legal.privacy,
    }));
    expect(await screen.findByRole("status")).toHaveTextContent(t.verificationSent);
    registration.unmount();

    const profile = render(<ProfileForm {...p} />);
    await screen.findByRole("heading", { name: t.profile });
    fireEvent.change(screen.getByLabelText(t.nickname), { target: { value: "Synthetic name" } });
    fireEvent.submit(screen.getByRole("form", { name: t.profile }));
    await waitFor(() => expect(p.account.updateProfile).toHaveBeenCalledWith({ display_name: "Synthetic name", language: locale }));
    expect(await screen.findByRole("status")).toHaveTextContent(t.profileSaved);
  });

  it("submits reset credentials only after a matching confirmation", async () => {
    const p = props(locale);
    p.gates.passwordRecovery = true;
    render(<PasswordRecoveryForm {...p} token="synthetic-one-time-token" />);
    fireEvent.change(screen.getByLabelText(t.newPassword), { target: { value: "synthetic-password-123" } });
    fireEvent.change(screen.getByLabelText(t.confirmPassword), { target: { value: "different-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: t.recovery }));
    expect(await screen.findByRole("alert")).toHaveTextContent(t.passwordMismatch);
    expect(p.extensions.resetPassword).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(t.confirmPassword), { target: { value: "synthetic-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: t.recovery }));
    await waitFor(() => expect(p.extensions.resetPassword).toHaveBeenCalledWith("synthetic-one-time-token", "synthetic-password-123", "synthetic-password-123"));
    expect(await screen.findByRole("status")).toHaveTextContent(t.passwordReset);
    expect(p.onNavigate).toHaveBeenCalledWith("/login");
  });

  it("requires password, exact email and DELETE before invoking the deletion adapter", async () => {
    const p = props(locale);
    p.gates.accountDeletion = true;
    render(<SecurityForm {...p} />);
    fireEvent.change(screen.getByLabelText(t.currentPassword), { target: { value: "synthetic-current-password" } });
    fireEvent.change(screen.getByLabelText(t.confirmEmail), { target: { value: "learner@example.test" } });
    fireEvent.change(screen.getByLabelText(t.confirmDelete), { target: { value: "DELETE" } });
    fireEvent.click(screen.getByRole("button", { name: t.deleteAccount }));
    await waitFor(() => expect(p.extensions.deleteAccount).toHaveBeenCalledWith({ password: "synthetic-current-password", confirmEmail: "learner@example.test", confirmation: "DELETE" }));
    expect(p.onNavigate).toHaveBeenCalledWith("/login");
    expect(await screen.findByRole("status")).toHaveTextContent(t.accountDeleted);
  });

  it("does not call deletion for empty credentials or a non-exact confirmation", () => {
    const p = props(locale);
    p.gates.accountDeletion = true;
    render(<SecurityForm {...p} />);
    const form = screen.getByRole("form", { name: t.deleteAccount });
    fireEvent.change(screen.getByLabelText(t.currentPassword), { target: { value: "synthetic-current-password" } });
    fireEvent.change(screen.getByLabelText(t.confirmEmail), { target: { value: "learner@example.test" } });
    fireEvent.change(screen.getByLabelText(t.confirmDelete), { target: { value: "delete" } });
    fireEvent.submit(form);
    expect(p.extensions.deleteAccount).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(t.confirmDelete), { target: { value: "DELETE" } });
    fireEvent.change(screen.getByLabelText(t.confirmEmail), { target: { value: "  " } });
    fireEvent.submit(form);
    expect(p.extensions.deleteAccount).not.toHaveBeenCalled();
  });

  it("keeps unsupported account mutations behind disabled capability gates", async () => {
    const p = props(locale);
    render(<SecurityForm {...p} />);
    expect(screen.getByRole("button", { name: t.deleteAccount })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: t.deleteAccount }));
    expect(p.extensions.deleteAccount).not.toHaveBeenCalled();
  });

  it("does not render insecure or script legal and support links", () => {
    const p = props(locale);
    p.legal = { ...p.legal, termsUrl: "http://legal.example.test/terms", privacyUrl: "javascript:alert(1)" };
    const legal = render(<LegalPage locale={locale} legal={p.legal} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText(t.legalMissing)).toBeInTheDocument();
    legal.unmount();
    render(<SupportPage locale={locale} supportUrl="http://support.example.test" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText(t.supportUnavailable)).toBeInTheDocument();
  });
});

it("localizes profile loading and normalized error states", async () => {
  const p = props("tg");
  let resolveProfile!: (value: ReturnType<typeof success> | typeof failure) => void;
  p.account.getProfile = vi.fn(() => new Promise((resolve) => { resolveProfile = resolve; })) as typeof p.account.getProfile;
  render(<ProfileForm {...p} />);
  expect(screen.getByRole("status")).toHaveTextContent(ACCOUNT_MESSAGES.tg.loadingProfile);
  await act(async () => resolveProfile(failure));
  expect(screen.getByRole("alert")).toHaveTextContent(ACCOUNT_MESSAGES.tg.requestFailed);
});
