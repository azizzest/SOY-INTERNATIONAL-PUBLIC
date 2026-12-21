import React from "react";
import { readFileSync } from "node:fs";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { AccountFeature } from "../../../src/features/account/AccountFeature";
import type { AccountActionsProps } from "../../../src/features/account/AccountActions";
import { ACCOUNT_MESSAGES } from "../../../src/features/account/messages";
import type { AccountLocale } from "../../../src/features/account/model";

const success = <T,>(value: T) => ({ ok: true as const, value });
function props(locale: AccountLocale): AccountActionsProps {
  return {
    locale,
    legal: { terms: "synthetic-terms-v1", privacy: "synthetic-privacy-v1", termsUrl: "/terms", privacyUrl: "/privacy" },
    preferences: { locale, theme: "system" },
    gates: { passwordRecovery: false, accountDeletion: false, streak: false },
    emailDeliveryGate: "disabled",
    account: {
      register: async () => success(undefined),
      login: async () => success({ authenticated: true, userId: "synthetic-user" }),
      getProfile: async () => success({ id: "synthetic-user", email: "learner@example.test", display_name: "Synthetic learner", language: locale, hsk_level: "1", verified: true }),
      updateProfile: async () => success({ ok: true as const }),
    },
    extensions: { logout: async () => success(undefined) },
    onPreferencesChange: () => undefined,
    onNavigate: () => undefined,
  };
}

afterEach(() => cleanup());

const accountCss = readFileSync(`${process.cwd()}/src/features/account/AccountFeature.css`, "utf8");
const tabletNavRules = accountCss.match(/@media \(max-width: 900px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
const authPanelRules = accountCss.match(/\.account-feature\[data-auth="true"\] \{([^}]*)\}/)?.[1] ?? "";

describe.each(["en", "ru", "tg"] as const)("account routes in %s", (locale) => {
  const t = ACCOUNT_MESSAGES[locale];
  it("uses the localized Settings label for the account destination and page heading", () => {
    const expected = { en: "Settings", ru: "Настройки", tg: "Танзимот" }[locale];
    expect(t.preferences).toBe(expected);
  });
  const routes: Array<[string, string]> = [
    ["/register", t.authHeadline.register], ["/login", t.authHeadline.login], ["/account/recovery", t.authHeadline.recovery],
    ["/account/profile", t.profile], ["/account/security", t.security],
    ["/account/achievements", t.achievements], ["/account/support", t.support],
    ["/account/about", t.about], ["/account/legal", t.legal], ["/settings", t.preferences],
  ];

  it.each(routes)("renders %s with localized route content", async (path, heading) => {
    render(<MemoryRouter initialEntries={[path]}><AccountFeature actions={props(locale)} /></MemoryRouter>);
    if (["/login", "/register", "/account/recovery"].includes(path)) expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeInTheDocument();
    else expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
  });

  it.each([
    ["/login", "login"],
    ["/register", "register"],
    ["/account/recovery", "recovery"],
    ["/reset-password?token=synthetic-one-time-token", "reset"],
  ] as const)("renders the localized Concept A introduction on %s", (path, key) => {
    render(<MemoryRouter initialEntries={[path]}><AccountFeature actions={props(locale)} /></MemoryRouter>);
    expect(screen.getByRole("heading", { level: 1, name: t.authHeadline[key] })).toBeInTheDocument();
    const formName = key === "login" ? t.login : key === "register" ? t.register : t.recovery;
    expect(screen.getByRole("form", { name: formName })).toBeInTheDocument();
    expect(screen.queryByText(t.authEyebrow[key])).not.toBeInTheDocument();
    expect(screen.getByText(t.authDescription[key])).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2, name: t.authHeadline[key] })).not.toBeInTheDocument();
    expect(authPanelRules).toContain("border: 0");
    expect(authPanelRules).toContain("background: transparent");
    const wordmark = screen.getByRole("img", { name: "soy — YOUR GATEWAY TO CHINA" });
    expect(wordmark).toHaveClass("brand-wordmark");
    expect(wordmark.closest(".account-feature__intro")).toBeInTheDocument();
    expect(document.querySelector(".account-feature__visual")).not.toBeInTheDocument();
  });

  it("keeps auth page titles specific and localized in all supported locales", () => {
    for (const title of Object.values(t.authHeadline)) expect(title.trim().length).toBeGreaterThan(2);
    expect(new Set(Object.values(t.authHeadline)).size).toBeGreaterThan(2);
  });

  it("removes the reset token from the address before showing the form, then uses the in-memory token", async () => {
    const actions = props(locale);
    actions.gates.passwordRecovery = true;
    const resetPassword = vi.fn(async () => success(undefined));
    actions.extensions.resetPassword = resetPassword;
    window.history.replaceState({}, "", "/reset-password?token=synthetic-one-time-token");
    const replaceState = vi.spyOn(window.history, "replaceState");
    render(<MemoryRouter initialEntries={["/reset-password?token=synthetic-one-time-token"]}><AccountFeature actions={actions} /></MemoryRouter>);
    expect(screen.getByRole("heading", { name: t.authHeadline.reset })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t.recovery })).toBeEnabled();
    expect(window.location.search).toBe("");
    expect(replaceState).toHaveBeenCalledWith(expect.anything(), "", "/reset-password");
    fireEvent.change(screen.getByLabelText(t.newPassword), { target: { value: "synthetic-password-123" } });
    fireEvent.change(screen.getByLabelText(t.confirmPassword), { target: { value: "synthetic-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: t.recovery }));
    await waitFor(() => expect(resetPassword).toHaveBeenCalledWith("synthetic-one-time-token", "synthetic-password-123", "synthetic-password-123"));
    replaceState.mockRestore();
    window.history.replaceState({}, "", "/");
  });

  it("fails closed when a reset token cannot be removed from the address", () => {
    window.history.replaceState({}, "", "/reset-password?token=synthetic-one-time-token");
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => { throw new DOMException("history blocked"); });
    render(<MemoryRouter initialEntries={["/reset-password?token=synthetic-one-time-token"]}><AccountFeature actions={props(locale)} /></MemoryRouter>);
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(window.location.search).toContain("token=synthetic-one-time-token");
    replaceState.mockRestore();
    window.history.replaceState({}, "", "/");
  });

  it("keeps account navigation separate from general settings", () => {
    render(<MemoryRouter initialEntries={["/settings"]}><AccountFeature actions={props(locale)} /></MemoryRouter>);
    expect(screen.queryByRole("navigation", { name: t.primaryNavigation })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: t.preferences })).toBeInTheDocument();
  });

  it("loads and updates only the source-backed profile fields on the account route", async () => {
    const actions = props(locale);
    const getProfile = vi.fn(async () => success({
      id: "synthetic-user", email: "learner@example.test", display_name: "Synthetic learner",
      language: locale, hsk_level: "1" as const, verified: true,
    }));
    const updateProfile = vi.fn(async () => success({ ok: true as const }));
    actions.account = { ...actions.account, getProfile, updateProfile };
    render(<MemoryRouter initialEntries={["/account/profile"]}><AccountFeature actions={actions} /></MemoryRouter>);
    expect(await screen.findByText(/learner@example\.test/)).toBeInTheDocument();
    expect(getProfile).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText(t.nickname), { target: { value: "Study partner" } });
    fireEvent.change(screen.getByLabelText(t.language), { target: { value: "tg" } });
    fireEvent.click(screen.getByRole("button", { name: t.save }));
    await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ display_name: "Study partner", language: "tg" }));
    expect(await screen.findByRole("status")).toHaveTextContent(t.profileSaved);
  });

  it("persists account settings through the local preference callback only", () => {
    const actions = props(locale);
    const onPreferencesChange = vi.fn();
    const updateProfile = vi.fn(async () => success({ ok: true as const }));
    actions.onPreferencesChange = onPreferencesChange;
    actions.account = { ...actions.account, updateProfile };
    render(<MemoryRouter initialEntries={["/settings/profile"]}><AccountFeature actions={actions} /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText(t.language), { target: { value: "ru" } });
    fireEvent.change(screen.getByLabelText(t.theme), { target: { value: "dark" } });
    fireEvent.click(screen.getByRole("button", { name: t.save }));
    expect(onPreferencesChange).toHaveBeenCalledWith({ locale: "ru", theme: "dark" });
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it("loads the verified streak route and keeps achievements explicitly unavailable", async () => {
    const actions = props(locale);
    actions.gates.streak = true;
    const loadStreak = vi.fn(async () => success({ current: 5, longest: 9, timezone: "Asia/Dushanbe", last_day: "2026-12-05" }));
    actions.extensions.loadStreak = loadStreak;
    render(<MemoryRouter initialEntries={["/account/achievements"]}><AccountFeature actions={actions} /></MemoryRouter>);
    expect(await screen.findByText(`${t.streak}: 5 · ${t.longestStreak}: 9`)).toBeInTheDocument();
    expect(loadStreak).toHaveBeenCalledOnce();
    expect(screen.getByText(t.achievementsUnavailable)).toBeInTheDocument();
  });

  it("keeps registration and recovery delivery disabled on their public routes", () => {
    const actions = props(locale);
    const register = vi.fn(async () => success(undefined));
    const requestPasswordRecovery = vi.fn(async () => success(undefined));
    actions.account = { ...actions.account, register };
    actions.extensions.requestPasswordRecovery = requestPasswordRecovery;
    actions.gates.passwordRecovery = true;
    actions.emailDeliveryGate = "disabled";

    const registration = render(<MemoryRouter initialEntries={["/register"]}><AccountFeature actions={actions} /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText(t.email), { target: { value: "learner@example.test" } });
    fireEvent.change(screen.getByLabelText(t.password), { target: { value: "synthetic-password-123" } });
    fireEvent.click(screen.getByLabelText(t.age));
    fireEvent.click(screen.getByLabelText(t.terms));
    fireEvent.click(screen.getByLabelText(t.privacy));
    fireEvent.submit(screen.getByRole("form", { name: t.register }));
    expect(screen.getByRole("button", { name: t.register })).toBeDisabled();
    expect(screen.getByText(t.emailGateClosed)).toBeInTheDocument();
    expect(t.emailGateClosed.toLowerCase()).not.toContain("environment");
    expect(register).not.toHaveBeenCalled();
    registration.unmount();

    render(<MemoryRouter initialEntries={["/account/recovery"]}><AccountFeature actions={actions} /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText(t.email), { target: { value: "learner@example.test" } });
    fireEvent.submit(screen.getByRole("form", { name: t.recovery }));
    expect(screen.getByRole("button", { name: t.recovery })).toBeDisabled();
    expect(screen.getByText(t.emailGateClosed)).toBeInTheDocument();
    expect(requestPasswordRecovery).not.toHaveBeenCalled();
  });

  it("keeps registration gated with learner-facing legal availability copy", () => {
    const actions = props(locale);
    actions.legal = { terms: "", privacy: "", termsUrl: "", privacyUrl: "" };
    render(<MemoryRouter initialEntries={["/register"]}><AccountFeature actions={actions} /></MemoryRouter>);
    expect(screen.getByRole("button", { name: t.register })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(t.legalMissing);
    expect(t.legalMissing.toLowerCase()).not.toContain("approved");
    expect(screen.getByLabelText(t.age)).toBeRequired();
    expect(screen.getByLabelText(t.terms)).toBeRequired();
    expect(screen.getByLabelText(t.privacy)).toBeRequired();
  });

  it("navigates between account areas through localized account controls", async () => {
    render(<MemoryRouter initialEntries={["/account/profile"]}><AccountFeature actions={props(locale)} /></MemoryRouter>);
    expect(await screen.findByRole("heading", { name: t.profile })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t.security }));
    expect(await screen.findByRole("heading", { name: t.security })).toBeInTheDocument();
  });

  it("keeps all localized destinations and sign out in one compact, touch-sized mobile nav row", () => {
    render(<MemoryRouter initialEntries={["/account/profile"]}><AccountFeature actions={props(locale)} /></MemoryRouter>);
    const row = document.querySelector(".account-feature__nav-row");
    const navigation = screen.getByRole("navigation", { name: t.primaryNavigation });
    expect(row?.contains(navigation)).toBe(true);
    expect(within(navigation).getAllByRole("button")).toHaveLength(7);
    for (const label of [t.profile, t.security, t.achievements, t.support, t.about, t.legal, t.preferences]) {
      expect(within(navigation).getByRole("button", { name: label })).toBeInTheDocument();
    }
    const signOut = screen.getByRole("button", { name: t.signOut });
    expect(row?.contains(signOut)).toBe(true);
    expect(signOut).toHaveAttribute("aria-label", t.signOut);
    expect(navigation).toHaveClass("account-navigation");
    expect(row).toHaveAttribute("data-account-nav-row", "true");
  });

  it("keeps the tablet destination rail scrollable and sign-out unwrapped", () => {
    expect(tabletNavRules).toContain("flex-wrap: nowrap");
    expect(tabletNavRules).toContain("overflow-x: auto");
    expect(tabletNavRules).toContain("min-width: max-content");
    expect(tabletNavRules).toContain("flex: 0 0 auto");
    expect(tabletNavRules).toContain("white-space: nowrap");
    expect(tabletNavRules).toContain("min-height: var(--tap-target, 2.75rem)");
    expect(tabletNavRules).toContain(".account-navigation-shell::after");
    expect(tabletNavRules).toContain("position: absolute");
    expect(tabletNavRules).toContain("inset-inline-end: 0;");
    expect(tabletNavRules).toContain('content: "›"');
    expect(tabletNavRules).toContain("width: 2.5rem");
    expect(tabletNavRules).toContain("padding-inline-end: 2.5rem");
    expect(tabletNavRules).toContain("z-index: 2");
    expect(tabletNavRules).toContain("background: var(--account-surface)");
  });
});
