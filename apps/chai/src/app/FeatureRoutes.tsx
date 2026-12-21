import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import type { AccountPort, AccountSession, Result } from "../../contracts/core";
import type { SoyLoginRequest, SoyRegisterRequest } from "../../contracts/soy-v1";
import { soyMeDecoder, soyOkDecoder } from "../api-client/decoders";
import { readPreferences, writePreferences } from "../features/account/model";
import { bindAccountPort } from "../features/account/port-adapter";
import "../features/learning/register";
import { LEARNING_RELEASE_GATES } from "../features/learning/flags.mjs";
import { useLocale } from "../platform/LocaleProvider";
import { useSession } from "../platform/SessionProvider";
import { useTheme } from "../platform/ThemeProvider";
import type { LearningView } from "../features/learning/LearningWorkspace";
import { isPublishedLesson } from "./StudyRoutes";
import { LearningOnboarding } from "./LearningOnboarding";

const AccountFeature = lazy(() => import("../features/account/AccountFeature").then((module) => ({ default: module.AccountFeature })));
const LearningWorkspace = lazy(() => import("../features/learning/LearningWorkspace").then((module) => ({ default: module.LearningWorkspace })));
const UniversityCatalog = lazy(() => import("../features/universities/UniversityCatalog").then((module) => ({ default: module.UniversityCatalog })));

function FeatureLoadingFallback() {
  const { t } = useTranslation();
  return <p className="feature-page" role="status">{t("common.loading")}</p>;
}

function asVoid<T>(result: Result<T>): Result<void> {
  return result.ok ? { ok: true, value: undefined } : { ok: false, error: result.error };
}

export function AccountRoute() {
  const { services, state } = useSession();
  const { locale, setLocale } = useLocale();
  const { setTheme } = useTheme();
  const location = useLocation();
  const [preferences, setPreferences] = useState(() => readPreferences(localStorage));
  const accountPort = useMemo<AccountPort>(() => {
    const fromState = (current: ReturnType<typeof services.session.getSnapshot>): Result<AccountSession> => {
      if (current.status === "authenticated" && current.user) return { ok: true, value: {
        authenticated: true, userId: current.user.id, emailVerified: current.user.verified, locale: current.user.language,
      } };
      if (current.status === "anonymous") return { ok: true, value: { authenticated: false } };
      if (current.error) return { ok: false, error: current.error };
      return { ok: false, error: { kind: "unavailable", message: "Session state is not ready." } };
    };
    return {
      async getSession(signal) {
        const result = await services.session.refresh(signal);
        return result.ok ? fromState(result.value) : { ok: false, error: result.error };
      },
      async register(input, signal) {
        return asVoid(await services.session.register(input as SoyRegisterRequest, signal));
      },
      async login(input, signal) {
        const result = await services.session.login(input as SoyLoginRequest, signal);
        return result.ok ? fromState(services.session.getSnapshot()) : { ok: false, error: result.error };
      },
      async logout(signal) { return services.session.logout(signal); },
      async renew(signal) {
        const result = await services.session.renew(signal);
        return result.ok ? fromState(services.session.getSnapshot()) : { ok: false, error: result.error };
      },
      async getProfile(signal) {
        const result = await services.api.request("/api/v1/me", { signal }, soyMeDecoder);
        return result.ok ? { ok: true, value: result.value.user } : { ok: false, error: result.error };
      },
      updateProfile(input, signal) { return services.session.updateProfile(input, signal); },
      async deleteAccount(input, signal) {
        const result = await services.api.request("/api/v1/account", {
          method: "DELETE", body: { current_password: input.password, confirm_email: input.confirmEmail, confirmation: input.confirmation }, cache: "no-store", signal,
        }, soyOkDecoder);
        return asVoid(result);
      },
    };
  }, [services]);
  const ports = useMemo(() => bindAccountPort(accountPort, services.api), [accountPort, services.api]);
  const actions = {
    ...ports,
    gates: { passwordRecovery: true, accountDeletion: true, streak: true },
    legal: { terms: "2026-11-24-r1", privacy: "2026-11-29-r2", termsUrl: "/terms/", privacyUrl: "/privacy/" },
    locale,
    preferences,
    onPreferencesChange(value: typeof preferences) {
      setPreferences(value); writePreferences(localStorage, value); void setLocale(value.locale); setTheme(value.theme);
    },
    onNavigate(_path: string) {},
    emailDeliveryGate: "approved-chai" as const,
  };
  if (location.pathname === "/account" && state.status === "anonymous") return <Navigate to="/login" replace />;
  if (location.pathname === "/account" && state.status === "loading") return <p role="status">Loading account session…</p>;
  return <Suspense fallback={<FeatureLoadingFallback />}><AccountFeature actions={actions} /></Suspense>;
}

export function LearningRoute() {
  const { services, state } = useSession();
  const audioSessionIdentity = state.status === "authenticated" && state.user
    ? `authenticated:${state.user.id}`
    : state.status;
  const { t } = useTranslation("learning");
  const location = useLocation();
  const navigate = useNavigate();
  const { level: levelParam, lessonId } = useParams();
  const pathLevel = levelParam && /^[1-4]$/.test(levelParam) ? Number(levelParam) : null;
  const query = new URLSearchParams(location.search);
  const queryLevel = query.get("level");
  const queryView = query.get("view");
  const canonicalLesson = Boolean(pathLevel && lessonId && isPublishedLesson(pathLevel, lessonId));
  const initialView: LearningView | undefined = canonicalLesson ? "lesson" : queryView === "words" || queryView === "cards" || queryView === "radicals" || queryView === "review" || queryView === "progress" || queryView === "recovery" || queryView === "certificates" || queryView === "finalExam" || queryView === "listening" ? queryView as LearningView : undefined;
  const [activeView, setActiveView] = useState<LearningView>(initialView ?? "words");
  useEffect(() => { setActiveView(initialView ?? "words"); }, [initialView]);
  const selectedLevel = pathLevel ?? (queryLevel && /^[1-4]$/.test(queryLevel) ? Number(queryLevel) : 1);
  const onSelectionChange = useCallback(({ level, lessonId: selectedLessonId }: { level: number; lessonId: string | null }) => {
    const canonicalLessonId = selectedLessonId && isPublishedLesson(level, selectedLessonId) ? selectedLessonId : null;
    const viewSuffix = !canonicalLessonId && initialView ? `&view=${initialView}` : "";
    const destination = canonicalLessonId
      ? `/learn/${level}/lessons/${encodeURIComponent(canonicalLessonId)}`
      : `/learn?level=${level}${viewSuffix}`;
    if (`${location.pathname}${location.search}` !== destination) navigate(destination, { replace: true });
  }, [initialView, location.pathname, location.search, navigate]);
  if (levelParam && !pathLevel) return <Navigate to="/learn/levels" replace />;
  if (lessonId && (!pathLevel || !isPublishedLesson(pathLevel, lessonId))) return <Navigate to={pathLevel ? `/learn/${pathLevel}` : "/learn/levels"} replace />;
  return <section className="feature-page">
    <LearningOnboarding />
    <Suspense fallback={<FeatureLoadingFallback />}>
      <LearningWorkspace service={services.learning} audio={services.audio} audioSessionIdentity={audioSessionIdentity} loadWritingReference={services.writingReferenceLoader} initialLevel={selectedLevel} initialLessonId={lessonId} initialView={initialView} onSelectionChange={onSelectionChange} onViewChange={setActiveView} />
    </Suspense>
    {activeView === "finalExam" || (activeView === "listening" && LEARNING_RELEASE_GATES.listening) ? <aside className="study-route-panel learning-release-gates learning-availability-notes" aria-label={t("page.title")}>
      {activeView === "finalExam" ? <p>{t("fourComponent.disabled")}</p> : null}
      {activeView === "listening" && LEARNING_RELEASE_GATES.listening ? <p>{t("listening.practiceNotice")}</p> : null}
    </aside> : null}
  </section>;
}

export function UniversitiesRoute() {
  const { services, state } = useSession();
  const { locale } = useLocale();
  if (state.status !== "authenticated") return <section className="feature-page"><h1>Universities</h1><p>Please sign in to view the catalog.</p></section>;
  return <section className="feature-page"><Suspense fallback={<FeatureLoadingFallback />}><UniversityCatalog api={services.universityApi} locale={locale} synthetic={services.synthetic} /></Suspense></section>;
}
