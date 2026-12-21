import { useLayoutEffect, useState } from "react";
import "./AccountFeature.css";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ACCOUNT_MESSAGES } from "./messages";
import type { AccountActionsProps } from "./AccountActions";
import {
  AboutPage, AccountNavigation, AchievementsPanel, LegalPage, LoginForm,
  PasswordRecoveryForm, PreferencesForm, ProfileForm, RegistrationForm,
  SecurityForm, SignOutButton, SupportPage,
} from "./AccountActions";

const accountArea = /^\/account(?:\/|$)/;

/** Portable route content; the application shell supplies providers and mounts it under a router. */
export function AccountFeature({ actions, supportUrl }: { actions: AccountActionsProps; supportUrl?: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const [resetToken, setResetToken] = useState(() => path === "/reset-password" ? new URLSearchParams(location.search).get("token") ?? undefined : undefined);
  const [resetReady, setResetReady] = useState(() => path !== "/reset-password" || !location.search);
  useLayoutEffect(() => {
    if (path !== "/reset-password") {
      setResetToken(undefined);
      setResetReady(true);
      return;
    }
    const token = new URLSearchParams(location.search).get("token") ?? undefined;
    setResetToken(token);
    if (location.search) {
      try {
        window.history.replaceState(window.history.state, "", location.pathname);
      } catch {
        // Keep the reset form hidden if the one-time token cannot be removed from the URL.
        setResetReady(false);
        return;
      }
    }
    setResetReady(true);
  }, [location.key, location.pathname, location.search, path]);
  const view = path === "/login" ? "login"
    : path === "/register" ? "register"
    : path === "/account/recovery" || path === "/reset-password" ? "recovery"
    : path === "/settings" || path.startsWith("/settings/") ? "settings"
    : path === "/account/security" ? "security"
    : path === "/account/achievements" ? "achievements"
    : path === "/account/profile" || path === "/account" ? "profile"
    : path === "/account/support" ? "support"
    : path === "/account/about" ? "about"
    : path === "/account/legal" ? "legal" : "content";
  const isAuth = view === "login" || view === "register" || view === "recovery";
  const copy = ACCOUNT_MESSAGES[actions.locale];
  const authKey = path === "/login" ? "login"
    : path === "/register" ? "register"
    : path === "/reset-password" ? "reset" : "recovery";
  const props: AccountActionsProps = { ...actions, onNavigate: (next) => navigate(next) };
  let page;

  if (path === "/login") page = <LoginForm {...props} />;
  else if (path === "/register") page = <RegistrationForm {...props} />;
  else if (path === "/account/recovery" || path === "/reset-password") {
    page = <PasswordRecoveryForm {...props} token={path === "/reset-password" ? resetToken : undefined} />;
  }
  else if (path === "/settings" || path.startsWith("/settings/")) page = <PreferencesForm {...props} />;
  else if (path === "/account/profile" || path === "/account") page = <ProfileForm {...props} />;
  else if (path === "/account/security") page = <SecurityForm {...props} />;
  else if (path === "/account/achievements") page = <AchievementsPanel {...props} />;
  else if (path === "/account/support") page = <SupportPage locale={props.locale} supportUrl={supportUrl} />;
  else if (path === "/account/about") page = <AboutPage locale={props.locale} />;
  else if (path === "/account/legal") page = <LegalPage locale={props.locale} legal={props.legal} />;
  else return <Navigate to="/account/profile" replace />;

  // Do not paint a reset form while its one-time token is still in the address bar.
  if (path === "/reset-password" && !resetReady) return null;

  const showAccountNavigation = accountArea.test(path) && path !== "/account/recovery";
  return <section className="account-feature" data-view={view} data-auth={isAuth ? "true" : undefined}>
    {isAuth ? <header className="account-feature__intro">
      <span className="brand-wordmark" role="img" aria-label="soy — YOUR GATEWAY TO CHINA" />
      <h1>{copy.authHeadline[authKey]}</h1>
      <p>{copy.authDescription[authKey]}</p>
    </header> : null}
    {showAccountNavigation ? <>
      <div className="account-feature__nav-row" data-account-nav-row="true">
        <AccountNavigation locale={props.locale} onNavigate={props.onNavigate} />
        <SignOutButton locale={props.locale} extensions={props.extensions} onNavigate={props.onNavigate} />
      </div>
    </> : null}
    {page}
  </section>;
}
