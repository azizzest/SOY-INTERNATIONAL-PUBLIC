import { Suspense } from "react";
import { VerifyEmailRoute } from "./VerifyEmailRoute";
import { useTranslation } from "react-i18next";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { LocaleProvider } from "../platform/LocaleProvider";
import { SessionProvider } from "../platform/SessionProvider";
import type { CoreServices } from "../platform/services";
import { ThemeProvider } from "../platform/ThemeProvider";
import { AppShell } from "./AppShell";
import { AccountRoute, LearningRoute, UniversitiesRoute } from "./FeatureRoutes";
import { DashboardRoute, HskLevelRoute, HskLevelsRoute, LessonZeroUnavailableRoute } from "./StudyRoutes";

function NotFoundRoute() {
  const { t } = useTranslation();
  return <section className="feature-page"><h1>{t("route.notFound")}</h1></section>;
}

function LoadingFallback() {
  const { t } = useTranslation();
  return <div role="status">{t("common.loading")}</div>;
}

export function App({ services }: { services: CoreServices }) {
  return <SessionProvider services={services}>
    <LocaleProvider>
      <ThemeProvider>
        <BrowserRouter>
          <Suspense fallback={<LoadingFallback />}>
            <Routes>
              <Route element={<AppShell />}>
                <Route path="/" element={<DashboardRoute />} />
                <Route path="/learn/levels" element={<HskLevelsRoute />} />
                <Route path="/learn/:level/lessons/lesson-0" element={<LessonZeroUnavailableRoute />} />
                <Route path="/learn/:level/lessons/:lessonId" element={<LearningRoute />} />
                <Route path="/learn/:level" element={<HskLevelRoute />} />
                <Route path="/learn" element={<LearningRoute />} />
                <Route path="/universities" element={<UniversitiesRoute />} />
                <Route path="/login" element={<AccountRoute />} />
                <Route path="/register" element={<AccountRoute />} />
                <Route path="/verify" element={<VerifyEmailRoute />} />
                <Route path="/reset-password" element={<AccountRoute />} />
                <Route path="/account/*" element={<AccountRoute />} />
                <Route path="/settings/*" element={<AccountRoute />} />
                <Route path="*" element={<NotFoundRoute />} />
              </Route>
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ThemeProvider>
    </LocaleProvider>
  </SessionProvider>;
}
