import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useLocale } from "../platform/LocaleProvider";
import { useSession } from "../platform/SessionProvider";
import { useTheme, type ThemePreference } from "../platform/ThemeProvider";
import { AppIcon, type AppIconName } from "./AppIcon";

const navigationItems: readonly {
  readonly to: string;
  readonly label: "nav.home" | "nav.learn" | "nav.universities" | "nav.account";
  readonly compactLabel: "nav.home" | "nav.learn" | "nav.universitiesShort" | "nav.account";
  readonly icon: AppIconName;
  readonly end?: boolean;
}[] = [
  { to: "/", label: "nav.home", compactLabel: "nav.home", icon: "home", end: true },
  { to: "/learn", label: "nav.learn", compactLabel: "nav.learn", icon: "learn" },
  { to: "/universities", label: "nav.universities", compactLabel: "nav.universitiesShort", icon: "universities" },
  { to: "/account", label: "nav.account", compactLabel: "nav.account", icon: "account" },
];

function PrimaryLinks() {
  const { t } = useTranslation();
  return <nav aria-label={t("nav.primary")} className="app-navigation">
    {navigationItems.map((item) => <NavLink
      key={item.to}
      to={item.to}
      end={item.end}
      className="app-nav-link"
      aria-label={t(item.label)}
    >
      <span className="app-nav-icon"><AppIcon name={item.icon} /></span>
      <span className="app-nav-label-full">{t(item.label)}</span>
      <span className="app-nav-label-compact">{t(item.compactLabel)}</span>
    </NavLink>)}
  </nav>;
}

export function AppShell() {
  const { t } = useTranslation();
  const { locale, setLocale } = useLocale();
  const { theme, setTheme } = useTheme();
  const { services, state } = useSession();
  const location = useLocation();
  const currentItem = navigationItems.find((item) => item.end
    ? location.pathname === item.to
    : location.pathname.startsWith(item.to)) ?? navigationItems[0]!;

  return <div className="app-frame">
    <a className="skip-link" href="#main-content">{t("a11y.skipToContent")}</a>
    <aside className="app-rail">
      <NavLink className="app-brand" to="/" aria-label={t("nav.brandHome")}>
        <span className="app-brand-mark" aria-hidden="true" />
        <span className="app-brand-text">
          <strong>soy</strong><small>YOUR GATEWAY TO CHINA</small>
        </span>
      </NavLink>
      <div className="app-nav-group">
        <p className="app-nav-group-label">{t("nav.groupStudy")}</p>
        <PrimaryLinks />
      </div>
      <div className="app-rail-footer">
        <strong>{t("brand.studyWithIntention")}</strong>
        <p>HSK 1–4</p>
      </div>
    </aside>
    <div className="app-main-column">
      <header className="app-header">
        <span className="app-current-view"><span>soy</span><span aria-hidden="true">›</span><strong>{t(currentItem.label)}</strong></span>
        <NavLink className="app-brand app-mobile-brand" to="/" aria-label={t("nav.brandHome")}>
          <span className="app-brand-mark" aria-hidden="true" />
          <span className="app-brand-text"><strong>soy</strong><small>YOUR GATEWAY TO CHINA</small></span>
        </NavLink>
        <div className="app-controls">
          <label className="app-control">
            <span className="sr-only">{t("locale.label")}</span>
            <select aria-label={t("locale.label")} value={locale} onChange={(event) => void setLocale(event.target.value as typeof locale)}>
              <option value="en">English</option><option value="ru">Русский</option><option value="tg">Тоҷикӣ</option>
            </select>
          </label>
          <label className="app-control">
            <span className="sr-only">{t("theme.label")}</span>
            <select aria-label={t("theme.label")} value={theme} onChange={(event) => setTheme(event.target.value as ThemePreference)}>
              <option value="system">{t("theme.system")}</option><option value="light">{t("theme.light")}</option><option value="dark">{t("theme.dark")}</option>
            </select>
          </label>
        </div>
      </header>
      <div className="session-status" aria-live="polite">
        {state.status === "loading" && t("session.loading")}
        {state.status === "anonymous" && t("session.guest")}
        {state.status === "unavailable" && <span role="status">{t("session.unavailable")}</span>}
        {state.status === "authenticated" && <>{t("session.signedIn")} · <span className="session-display-name">{state.user?.display_name}</span></>}
        {state.status === "error" && <><span role="alert">{t("session.problem")}</span><button type="button" onClick={() => void services.session.refresh()}>{t("session.retry")}</button></>}
      </div>
      <main id="main-content" className="app-main" tabIndex={-1}><Outlet /></main>
    </div>
  </div>;
}
