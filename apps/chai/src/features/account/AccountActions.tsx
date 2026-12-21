import { useEffect, useState } from "react";
import type { ButtonHTMLAttributes, FormEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AccountPort, AccountProfile, Locale, RegisterInput, Result } from "../../../contracts/core";
import { accountNickname, canUseEmailDelivery, registrationPayload, type AccountLocale, type AccountTheme, type Preferences, type RegistrationIssue } from "./model";
import "./messages";
import type { AccountMessages } from "./messages";

export interface LegalVersions { terms: string; privacy: string; termsUrl: string; privacyUrl: string }
export type RegistrationPayload = RegisterInput;
export type ProfileSnapshot = Pick<AccountProfile, "email" | "display_name" | "language">;
export type AccountApi = Pick<AccountPort, "register" | "login" | "getProfile" | "updateProfile">;
/** Explicit gates prevent unverified routes/providers from being called by account UI. */
export interface AccountActionGates {
  passwordRecovery: boolean;
  accountDeletion: boolean;
  streak: boolean;
}
export interface AccountExtension {
  requestPasswordRecovery?(email: string): Promise<Result<void>>;
  resetPassword?(token: string, password: string, confirmation: string): Promise<Result<void>>;
  deleteAccount?(input: { password: string; confirmEmail: string; confirmation: "DELETE" }): Promise<Result<void>>;
  loadStreak?(): Promise<Result<{ current: number; longest: number; timezone: string; last_day: string | null }>>;
  logout(): Promise<Result<void>>;
}
export interface AccountActionsProps {
  account: AccountApi;
  extensions: AccountExtension;
  gates: AccountActionGates;
  legal: LegalVersions;
  locale: AccountLocale;
  preferences: Preferences;
  onPreferencesChange(value: Preferences): void;
  onNavigate(path: string): void;
  /** Keep false until an isolated CHAI email route/provider is approved. */
  emailDeliveryGate?: "disabled" | "approved-chai";
}

function safeLink(value: string): string | undefined {
  if (!value) return undefined;
  try { const url = new URL(value, "https://soyint.org"); return url.protocol === "https:" ? value : undefined; } catch { return undefined; }
}
function useAccountMessages(locale: AccountLocale): AccountMessages {
  const { i18n } = useTranslation("account");
  return i18n.getResourceBundle(locale, "account") as AccountMessages;
}
function Button({ children, ...props }: { children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) { return <button {...props}>{children}</button>; }
function ResultNotice({ locale, result, success }: { locale: AccountLocale; result: Result<unknown> | null; success?: string }) {
  const t = useAccountMessages(locale);
  if (result?.ok) return <p role="status" aria-live="polite" aria-atomic="true">{success ?? t.saved}</p>;
  if (result && !result.ok) return <p role="alert" aria-live="assertive" aria-atomic="true">{result.error.kind === "rate_limited" ? t.rateLimited : t.requestFailed}</p>;
  return null;
}
function IntegrationNotice({ locale }: { locale: AccountLocale }) { return <p role="note">{useAccountMessages(locale).integrationUnavailable}</p>; }

export function AccountNavigation({ locale, onNavigate }: Pick<AccountActionsProps, "locale" | "onNavigate">) {
  const t = useAccountMessages(locale);
  return <div className="account-navigation-shell">
    <nav aria-label={t.primaryNavigation} className="account-navigation">
      <button onClick={() => onNavigate("/account/profile")}>{t.profile}</button>
      <button onClick={() => onNavigate("/account/security")}>{t.security}</button>
      <button onClick={() => onNavigate("/account/achievements")}>{t.achievements}</button>
      <button onClick={() => onNavigate("/account/support")}>{t.support}</button>
      <button onClick={() => onNavigate("/account/about")}>{t.about}</button>
      <button onClick={() => onNavigate("/account/legal")}>{t.legal}</button>
      <button onClick={() => onNavigate("/settings")}>{t.preferences}</button>
    </nav>
  </div>;
}

export function RegistrationForm(props: AccountActionsProps) {
  const t = useAccountMessages(props.locale);
  const [result, setResult] = useState<Result<void> | null>(null);
  const [issues, setIssues] = useState<RegistrationIssue[]>([]);
  const [submitting, setSubmitting] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const prepared = registrationPayload({
      email: String(form.get("email") ?? ""), password: String(form.get("password") ?? ""),
      displayName: String(form.get("displayName") ?? ""), ageConfirmed: form.has("ageConfirmed"),
      termsAccepted: form.has("termsAccepted"), privacyAcknowledged: form.has("privacyAcknowledged"),
      termsVersion: props.legal.terms, privacyVersion: props.legal.privacy,
    });
    if (!prepared.ok) { setIssues(prepared.issues); return; }
    if (!canUseEmailDelivery(props.emailDeliveryGate)) return;
    if (submitting) return;
    setIssues([]);
    setResult(null);
    setSubmitting(true);
    try {
      const response = await props.account.register(prepared.value);
      if (!response.ok && response.error.kind === "validation") {
        const fields = response.error.validationErrors ?? [];
        const mapping: Record<string, RegistrationIssue> = {
          invalid_email: "email_invalid", password_too_short: "password_too_short",
          display_name_too_long: "display_name_too_long", age_confirmation_required: "age_required",
          terms_required: "terms_required", privacy_acknowledgement_required: "privacy_required",
          terms_version_required: "legal_version_missing", privacy_version_required: "legal_version_missing",
        };
        const mapped = [...new Set(fields.flatMap(field => mapping[field] ? [mapping[field]] : []))];
        if (mapped.length) { setIssues(mapped); return; }
      }
      setResult(response);
    } finally { setSubmitting(false); }
  }
  return <form onSubmit={submit} noValidate aria-label={t.register}>
    <label>{t.email}<input name="email" type="email" autoComplete="email" required /></label>
    <label>{t.nickname}<input name="displayName" autoComplete="nickname" /></label>
    <label>{t.password}<input name="password" type="password" autoComplete="new-password" minLength={12} required /></label>
    <label><input name="ageConfirmed" type="checkbox" required />{t.age}</label>
    <label><input name="termsAccepted" type="checkbox" required />{safeLink(props.legal.termsUrl) ? <a href={safeLink(props.legal.termsUrl)}>{t.terms}</a> : t.terms}</label>
    <label><input name="privacyAcknowledged" type="checkbox" required />{safeLink(props.legal.privacyUrl) ? <a href={safeLink(props.legal.privacyUrl)}>{t.privacy}</a> : t.privacy}</label>
    {issues.map((issue) => <p role="alert" key={issue}>{t.registrationIssues[issue]}</p>)}
    {!props.legal.terms || !props.legal.privacy ? <p role="alert">{t.legalMissing}</p> : null}
    <Button type="submit" disabled={submitting || !props.legal.terms || !props.legal.privacy || !canUseEmailDelivery(props.emailDeliveryGate)}>{t.register}</Button>
    <button type="button" onClick={() => props.onNavigate("/login")}>{t.login}</button>
    {!canUseEmailDelivery(props.emailDeliveryGate) ? <p role="note">{t.emailGateClosed}</p> : null}
    {result && !result.ok && result.error.code === "email_delivery_unavailable"
      ? <p role="alert">{t.registrationDeliveryFailed}</p>
      : result && !result.ok && result.error.kind === "network"
        ? <p role="alert">{t.registrationNetwork}</p>
        : <ResultNotice locale={props.locale} result={result} success={t.verificationSent} />}
    {issues.includes("legal_version_missing") ? <p role="alert">{t.registrationRefresh}</p> : null}
  </form>;
}

export function LoginForm(props: AccountActionsProps) {
  const t = useAccountMessages(props.locale);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const result = await props.account.login({ email: String(form.get("email") ?? ""), password: String(form.get("password") ?? "") });
    setResult(result);
    if (result.ok) props.onNavigate("/account/profile");
  }
  return <form onSubmit={submit} aria-label={t.login}>
    <label>{t.email}<input name="email" type="email" autoComplete="username" required /></label>
    <label>{t.password}<input name="password" type="password" autoComplete="current-password" required /></label>
    <Button type="submit">{t.login}</Button>
    <button type="button" onClick={() => props.onNavigate("/account/recovery")}>{t.recovery}</button>
    <button type="button" onClick={() => props.onNavigate("/register")}>{t.register}</button>
    <ResultNotice locale={props.locale} result={result} success={t.loginSuccess} />
  </form>;
}

export function PasswordRecoveryForm(props: AccountActionsProps & { token?: string }) {
  const t = useAccountMessages(props.locale);
  const [result, setResult] = useState<Result<void> | null>(null);
  const [passwordMismatch, setPasswordMismatch] = useState(false);
  const enabled = props.gates.passwordRecovery && (props.token ? Boolean(props.extensions.resetPassword) : Boolean(props.extensions.requestPasswordRecovery && canUseEmailDelivery(props.emailDeliveryGate)));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!enabled) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("newPassword") ?? "");
    const confirmation = String(form.get("confirmation") ?? "");
    if (props.token && props.extensions.resetPassword) {
      if (password !== confirmation) { setPasswordMismatch(true); return; }
      setPasswordMismatch(false);
      const reset = await props.extensions.resetPassword(props.token, password, confirmation);
      setResult(reset);
      if (reset.ok) props.onNavigate("/login");
    }
    else if (props.extensions.requestPasswordRecovery) setResult(await props.extensions.requestPasswordRecovery(String(form.get("email") ?? "").trim()));
  }
  return <form onSubmit={submit} aria-label={t.recovery}>
    {props.token ? <><label>{t.newPassword}<input name="newPassword" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label><label>{t.confirmPassword}<input name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={1024} required /></label></> : <label>{t.email}<input name="email" type="email" autoComplete="email" required /></label>}
    {passwordMismatch ? <p role="alert">{t.passwordMismatch}</p> : null}
    <Button type="submit" disabled={!enabled}>{t.recovery}</Button>
    <button type="button" onClick={() => props.onNavigate("/login")}>{t.login}</button>
    {!props.gates.passwordRecovery ? <IntegrationNotice locale={props.locale} /> : null}
    {!props.token && props.gates.passwordRecovery && !canUseEmailDelivery(props.emailDeliveryGate) ? <p role="note">{t.emailGateClosed}</p> : null}
    <ResultNotice locale={props.locale} result={result} success={props.token ? t.passwordReset : t.recoverySent} />
  </form>;
}

export function ProfileForm(props: AccountActionsProps) {
  const t = useAccountMessages(props.locale);
  const [profileResult, setProfileResult] = useState<Result<ProfileSnapshot> | null>(null);
  const [saveResult, setSaveResult] = useState<Result<unknown> | null>(null);
  useEffect(() => {
    let mounted = true;
    void props.account.getProfile().then((result) => { if (mounted) setProfileResult(result); });
    return () => { mounted = false; };
  }, [props.account]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    setSaveResult(await props.account.updateProfile({ display_name: accountNickname(String(form.get("nickname") ?? "")), language: String(form.get("language")) as Locale }));
  }
  if (!profileResult) return <p role="status" aria-live="polite">{t.loadingProfile}</p>;
  if (!profileResult.ok) return <ResultNotice locale={props.locale} result={profileResult} />;
  const profile = profileResult.value;
  return <form onSubmit={submit} aria-labelledby="account-profile-title">
    <h1 id="account-profile-title">{t.profile}</h1><p>{t.email}: {profile.email}</p>
    <label>{t.nickname}<input name="nickname" defaultValue={profile.display_name} maxLength={80} /></label>
    <label>{t.language}<select name="language" defaultValue={profile.language}>
      <option value="en">English</option><option value="ru">Русский</option><option value="tg">Тоҷикӣ</option>
    </select></label>
    <Button type="submit">{t.save}</Button><ResultNotice locale={props.locale} result={saveResult} success={t.profileSaved} />
  </form>;
}

export function SecurityForm(props: AccountActionsProps) {
  const t = useAccountMessages(props.locale);
  const [deleteResult, setDeleteResult] = useState<Result<void> | null>(null);
  const deleteEnabled = props.gates.accountDeletion && Boolean(props.extensions.deleteAccount);
  async function deleteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!deleteEnabled || !props.extensions.deleteAccount) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    const confirmEmail = String(form.get("confirmEmail") ?? "").trim();
    if (!password || !confirmEmail || String(form.get("confirmation")) !== "DELETE") return;
    const result = await props.extensions.deleteAccount({
      password,
      confirmEmail,
      confirmation: "DELETE",
    });
    setDeleteResult(result);
    if (result.ok) props.onNavigate("/login");
  }
  return <section aria-labelledby="account-security-title">
    <h1 id="account-security-title">{t.security}</h1>
    <form onSubmit={deleteSubmit} aria-labelledby="account-delete-title">
      <h2 id="account-delete-title">{t.deleteAccount}</h2><p>{t.deleteWarning}</p>
      <label>{t.currentPassword}<input name="password" type="password" autoComplete="current-password" required /></label>
      <label>{t.confirmEmail}<input name="confirmEmail" type="email" autoComplete="email" required /></label>
      <label>{t.confirmDelete}<input name="confirmation" aria-label={t.confirmDelete} required /></label>
      <Button type="submit" className="danger" disabled={!deleteEnabled}>{t.deleteAccount}</Button>
      {!deleteEnabled ? <IntegrationNotice locale={props.locale} /> : null}
      <ResultNotice locale={props.locale} result={deleteResult} success={t.accountDeleted} />
    </form>
  </section>;
}

export function AchievementsPanel(props: AccountActionsProps) {
  const t = useAccountMessages(props.locale);
  const [streakResult, setStreakResult] = useState<Result<{ current: number; longest: number; timezone: string; last_day: string | null }> | null>(null);
  useEffect(() => {
    let mounted = true;
    if (props.gates.streak && props.extensions.loadStreak) void props.extensions.loadStreak().then((result) => { if (mounted) setStreakResult(result); });
    return () => { mounted = false; };
  }, [props.extensions, props.gates.streak]);
  return <section aria-labelledby="account-achievements-title">
    <h1 id="account-achievements-title">{t.achievements}</h1><h2>{t.streak}</h2>
    {props.gates.streak ? !streakResult ? <p role="status" aria-live="polite">{t.loadingStreak}</p> : streakResult.ok ? <p>{t.streak}: {streakResult.value.current} · {t.longestStreak}: {streakResult.value.longest}</p> : <ResultNotice locale={props.locale} result={streakResult} /> : <p role="note">{t.streakUnavailable}</p>}
    <p role="note">{t.achievementsUnavailable}</p>
  </section>;
}

export function PreferencesForm(props: AccountActionsProps) {
  const t = useAccountMessages(props.locale);
  const [value, setValue] = useState(props.preferences);
  const [saved, setSaved] = useState(false);
  return <form onSubmit={(event) => { event.preventDefault(); props.onPreferencesChange(value); setSaved(true); }} aria-labelledby="account-preferences-title">
    <h1 id="account-preferences-title">{t.preferences}</h1>
    <label>{t.language}<select aria-label={t.language} value={value.locale} onChange={(event) => setValue({ ...value, locale: event.target.value as AccountLocale })}>
      <option value="en">English</option><option value="ru">Русский</option><option value="tg">Тоҷикӣ</option>
    </select></label>
    <label>{t.theme}<select aria-label={t.theme} value={value.theme} onChange={(event) => setValue({ ...value, theme: event.target.value as AccountTheme })}>
      <option value="system">{t.systemTheme}</option><option value="light">{t.lightTheme}</option><option value="dark">{t.darkTheme}</option>
    </select></label>
    <Button type="submit">{t.save}</Button>{saved ? <p role="status" aria-live="polite">{t.saved}</p> : null}
  </form>;
}

export function AboutPage({ locale }: { locale: AccountLocale }) { const t = useAccountMessages(locale); return <article><h1>{t.about}</h1><p>{t.aboutBody}</p></article>; }
export function LegalPage({ locale, legal }: { locale: AccountLocale; legal: LegalVersions }) {
  const t = useAccountMessages(locale); const termsUrl = safeLink(legal.termsUrl); const privacyUrl = safeLink(legal.privacyUrl);
  return <article aria-labelledby="account-legal-title"><h1 id="account-legal-title">{t.legal}</h1>
    {termsUrl && legal.terms ? <p><a href={termsUrl}>{t.termsTitle} ({legal.terms})</a></p> : <p>{t.legalMissing}</p>}
    {privacyUrl && legal.privacy ? <p><a href={privacyUrl}>{t.privacyTitle} ({legal.privacy})</a></p> : null}
  </article>;
}
export function SupportPage({ locale, supportUrl }: { locale: AccountLocale; supportUrl?: string }) {
  const t = useAccountMessages(locale); const url = supportUrl ? safeLink(supportUrl) : undefined;
  return <article aria-labelledby="account-support-title"><h1 id="account-support-title">{t.support}</h1>{url ? <p><a href={url}>{t.support}</a></p> : <p>{t.supportUnavailable}</p>}</article>;
}
export function SignOutButton({ locale, extensions, onNavigate }: Pick<AccountActionsProps, "locale" | "extensions" | "onNavigate">) {
  const t = useAccountMessages(locale); const [result, setResult] = useState<Result<void> | null>(null);
  async function signOut() { const response = await extensions.logout(); setResult(response); if (response.ok) onNavigate("/login"); }
  return <div><button aria-label={t.signOut} onClick={() => void signOut()}>{t.signOut}</button><ResultNotice locale={locale} result={result} success={t.signOutSuccess} /></div>;
}
