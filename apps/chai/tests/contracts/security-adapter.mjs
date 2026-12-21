import { readFile, readdir } from "node:fs/promises";
import { resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const PRIVATE_KEY = /password|token|secret|authorization|cookie|csrf|email|user_id|display_name/i;
const PRIVATE_AUTH_POSTS = new Set([
  "POST /api/v1/auth/register", "POST /api/v1/auth/login",
  "POST /api/v1/auth/resend-verification", "POST /api/v1/auth/request-reset",
  "POST /api/v1/auth/reset",
]);

function asHeaders(value) {
  if (value instanceof Headers) return new Headers(value);
  return new Headers(value ?? {});
}

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, PRIVATE_KEY.test(key) ? "[REDACTED]" : redact(child)]));
}

function secondsNow(value, fixture) {
  if (typeof value === "function") value = value();
  if (value instanceof Date) return Math.floor(value.getTime() / 1000);
  if (typeof value === "number" && Number.isFinite(value)) return value > 10_000_000_000 ? Math.floor(value / 1000) : value;
  return Number(fixture.clock?.now ?? 0);
}

function safeCookieValue(cookie) {
  const match = String(cookie ?? "").match(/(?:^|;\s*)soyint_session=([^;]+)/);
  return match?.[1] ?? null;
}

function safeResponseHeaders(headers) {
  const result = Object.fromEntries(new Headers(headers).entries());
  if (result["set-cookie"]) result["set-cookie"] = result["set-cookie"].replace(/(soyint_session=)[^;]*/i, "$1[REDACTED]");
  return result;
}

async function artifactFiles() {
  const files = [];
  for (const directory of ["dist", "build"]) {
    const base = resolve(root, directory);
    async function walk(folder) {
      let entries;
      try { entries = await readdir(folder, { withFileTypes: true }); }
      catch (error) { if (error?.code === "ENOENT") return; throw error; }
      for (const entry of entries) {
        const path = resolve(folder, entry.name);
        if (entry.isDirectory()) await walk(path);
        else if (entry.isFile()) files.push({ path: relative(root, path).split(sep).join("/"), content: await readFile(path, "utf8") });
      }
    }
    await walk(base);
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Isolated application/API adapter for SECURITY tests. It invokes CORE's real
 * ApiClient, but the HTTP responder is synthetic and never reaches SOY or an
 * external provider. This proves client behavior only, not Worker enforcement.
 */
export async function createSecurityHarness({ fixture, now } = {}) {
  if (!fixture || !Array.isArray(fixture.approvedOrigins) || !Array.isArray(fixture.sessions)) {
    throw new TypeError("A synthetic SECURITY fixture with approvedOrigins and sessions is required.");
  }
  const fixtureCopy = structuredClone(fixture);
  const network = [];
  let currentRequest = null;
  let lastResponse = null;
  let vite;
  let appModules;
  const appOrigin = fixtureCopy.approvedOrigins[0];

  const fetcher = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = String(init.method ?? "GET").toUpperCase();
    const requestHeaders = new Headers(init.headers);
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const captured = {
      method,
      path: url.pathname,
      headers: Object.fromEntries([...requestHeaders.entries()].map(([key, value]) => [key, PRIVATE_KEY.test(key) ? "[REDACTED]" : value])),
      body: redact(body),
      credentials: init.credentials,
      cache: init.cache,
    };
    network.push(captured);

    const incoming = currentRequest ?? {};
    const requestOrigin = incoming.origin ?? appOrigin;
    const incomingHeaders = asHeaders(incoming.headers);
    const isPublicAuth = PRIVATE_AUTH_POSTS.has(`${method} ${url.pathname}`);
    const isMutation = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
    const sessionToken = safeCookieValue(incoming.cookie);
    const session = fixtureCopy.sessions.find((item) => item.token === sessionToken);
    const user = session && fixtureCopy.users.find((item) => item.id === session.userId && item.active);
    const expired = session && Number(session.expiresAt) <= secondsNow(now, fixtureCopy);
    const privatePath = /^\/api\/v1\/(?:me(?:\/|$)|account(?:\/|$)|slm(?:\/|$)|university-favorites(?:\/|$)|university-applications(?:\/|$))/.test(url.pathname);
    let status = 501;
    let responseBody = { error: "synthetic_route_not_stubbed" };
    const responseHeaders = new Headers({ "content-type": "application/json", "cache-control": privatePath ? "private, no-store" : "no-store" });

    if (requestOrigin && !fixtureCopy.approvedOrigins.includes(requestOrigin)) {
      status = 403;
      responseBody = { error: "synthetic_origin_denied" };
    } else if (isMutation && incomingHeaders.get("sec-fetch-site") === "cross-site") {
      status = 403;
      responseBody = { error: "synthetic_fetch_metadata_denied" };
    } else if (privatePath && (!session || !user || expired)) {
      status = 401;
      responseBody = { error: "unauthenticated" };
    } else if (isMutation && !isPublicAuth && (!session || !user || expired || requestHeaders.get("x-csrf-token") !== session.csrf)) {
      status = 403;
      responseBody = { error: "csrf_or_session_invalid" };
    } else if (url.pathname === "/api/v1/me" && method === "GET" && session && user && !expired) {
      status = 200;
      responseBody = incoming.meResponse ?? {
        user: { id: user.id, email: `${user.id}@example.invalid`, display_name: user.id, language: "en", hsk_level: "1", verified: true },
        onboarding: { status: "completed", required: false }, csrf_token: session.csrf, renewal_due: false,
      };
    } else if (url.pathname === "/api/v1/auth/login" && method === "POST") {
      status = 200;
      const loginSession = fixtureCopy.sessions.find((item) => item.userId === (incoming.userId ?? fixtureCopy.users.find((entry) => entry.active)?.id) && Number(item.expiresAt) > secondsNow(now, fixtureCopy));
      responseBody = { ok: true, verified: true, onboarding_required: false, csrf_token: loginSession?.csrf ?? "synthetic-login-csrf", user_id: loginSession?.userId ?? "synthetic-learner" };
      if (loginSession) responseHeaders.append("set-cookie", `soyint_session=${loginSession.token}; Path=/; HttpOnly; Secure; SameSite=Lax`);
    } else if (url.pathname === "/api/v1/auth/logout" && method === "POST") {
      status = 200;
      responseBody = { ok: true };
      responseHeaders.append("set-cookie", "soyint_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
    } else if (url.pathname === "/api/v1/auth/renew" && method === "POST") {
      status = 200;
      responseBody = { renewed: true };
    } else {
      const responses = fixtureCopy.responses ?? {};
      const configured = responses[`${method} ${url.pathname}`];
      if (configured && typeof configured === "object") {
        status = Number(configured.status ?? 200);
        responseBody = configured.body ?? configured;
        for (const [key, value] of Object.entries(configured.headers ?? {})) responseHeaders.set(key, String(value));
      }
    }
    lastResponse = { status, headers: safeResponseHeaders(responseHeaders) };
    return Response.json(responseBody, { status, headers: responseHeaders });
  };

  const { createApiClient } = await (async () => {
    vite = await createServer({ configFile: resolve(root, "vite.config.ts"), root, appType: "custom", logLevel: "silent", server: { middlewareMode: true, hmr: false } });
    return vite.ssrLoadModule("/src/api-client/api-client.ts");
  })();
  const api = createApiClient({
    origin: appOrigin,
    fetcher,
    csrfTokens: { getSessionBoundToken: async () => asHeaders(currentRequest?.headers).get("x-csrf-token") },
  });

  return {
    async request({ method = "GET", path, origin = appOrigin, headers = {}, body, cookie, userId, meResponse } = {}) {
      currentRequest = { origin, headers, body, cookie, userId, meResponse };
      lastResponse = null;
      try {
        const result = await api.request(path, { method, body }, { decode: (value) => value });
        if (result.ok) return { status: lastResponse?.status ?? 200, headers: lastResponse?.headers ?? {}, body: result.value };
        const status = result.error.status ?? (result.error.kind === "csrf_unavailable" || result.error.kind === "forbidden" ? 403 : 500);
        return { status: lastResponse?.status ?? status, headers: lastResponse?.headers ?? {}, body: { error: result.error.kind, code: result.error.code } };
      } finally {
        currentRequest = null;
      }
    },
    async render({ route = "/", user = {}, params = {} } = {}) {
      if (!appModules) {
        const [components, account] = await Promise.all([
          vite.ssrLoadModule("/src/app/components.tsx"),
          vite.ssrLoadModule("/src/features/account/AccountActions.tsx"),
        ]);
        appModules = { ...components, ...account };
      }
      const locale = ["en", "ru", "tg"].includes(params.locale) ? params.locale : "en";
      const userText = String(user.display_name ?? params.text ?? "");
      let element;
      if (route === "/account/legal" || route === "legal") {
        element = React.createElement(appModules.LegalPage, { locale, legal: {
          terms: String(params.terms ?? userText), privacy: String(params.privacy ?? "synthetic-policy"),
          termsUrl: String(params.termsUrl ?? "https://example.invalid/terms"), privacyUrl: String(params.privacyUrl ?? "https://example.invalid/privacy"),
        } });
      } else if (route === "/account/support" || route === "support") {
        element = React.createElement(appModules.SupportPage, { locale, supportUrl: String(params.href ?? "javascript:alert(1)") });
      } else {
        element = React.createElement("main", null,
          React.createElement("p", null, userText),
          React.createElement(appModules.SafeExternalLink, { href: String(params.href ?? "https://example.invalid/") }, String(params.linkText ?? userText)),
        );
      }
      return { html: renderToStaticMarkup(element), route };
    },
    capturedNetworkRequests() { return network.map((request) => structuredClone(request)); },
    publicArtifactFiles: artifactFiles,
    async close() { if (vite) await vite.close(); },
  };
}
