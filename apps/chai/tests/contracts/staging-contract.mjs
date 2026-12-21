const productionDomains = new Set(["soyint.org", "www.soyint.org", "api.soyint.org"]);

function exactHttpsOrigin(value, variableName) {
  let url;
  try { url = new URL(value); }
  catch { throw new Error(`${variableName} must be an exact HTTPS origin.`); }
  if (url.protocol !== "https:" || url.origin !== value || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`${variableName} must be an exact HTTPS origin without credentials, path, query, or fragment.`);
  }
  if (url.hostname.endsWith(".")) {
    throw new Error(`${variableName} must not use a trailing-dot hostname.`);
  }
  if (productionDomains.has(url.hostname) || url.hostname.endsWith(".soyint.org")) {
    throw new Error(`${variableName} must not identify a SOY production domain.`);
  }
  return url.origin;
}

export function readStagingConfig(env = process.env, { authenticated = false } = {}) {
  if (env.CHAI_STAGING_ENVIRONMENT !== "staging") throw new Error("Set CHAI_STAGING_ENVIRONMENT=staging only after staging approval.");
  if (!env.CHAI_STAGING_APPROVAL_REF?.trim()) throw new Error("CHAI_STAGING_APPROVAL_REF is required; staging approval is not recorded.");
  const origin = exactHttpsOrigin(env.CHAI_STAGING_ORIGIN ?? "", "CHAI_STAGING_ORIGIN");
  const approvedConnectOrigins = (env.CHAI_STAGING_APPROVED_CONNECT_ORIGINS ?? "")
    .split(",").map((item) => item.trim()).filter(Boolean)
    .map((item) => exactHttpsOrigin(item, "CHAI_STAGING_APPROVED_CONNECT_ORIGINS"));
  if (approvedConnectOrigins.includes(origin)) throw new Error("CHAI_STAGING_APPROVED_CONNECT_ORIGINS must contain API origins only, not the Pages origin.");
  if (!authenticated) return { origin, approvedConnectOrigins };

  if (env.CHAI_STAGING_AUTHORIZED !== "YES") throw new Error("Set CHAI_STAGING_AUTHORIZED=YES for an explicitly approved authenticated browser run.");
  if (!env.CHAI_STAGING_EMAIL?.trim() || !env.CHAI_STAGING_PASSWORD) {
    throw new Error("CHAI_STAGING_EMAIL and CHAI_STAGING_PASSWORD are required for the synthetic staging account.");
  }
  return { origin, approvedConnectOrigins };
}

function requiredHeader(headers, name) {
  const value = headers.get(name);
  if (!value?.trim()) throw new Error(`Missing deployed response header: ${name}`);
  return value.trim();
}

function parseCsp(value) {
  const directives = new Map();
  for (const raw of value.split(";")) {
    const [name, ...sources] = raw.trim().split(/\s+/).filter(Boolean);
    if (!name) continue;
    const key = name.toLowerCase();
    if (directives.has(key)) throw new Error(`Duplicate CSP directive: ${key}`);
    directives.set(key, sources.map((source) => source.toLowerCase()));
  }
  return directives;
}

function sourceListMatches(actual, expected) {
  if (!actual || actual.length !== expected.length) return false;
  return [...actual].sort().every((source, index) => source === [...expected].sort()[index]);
}

export function verifyDeployedHeaders(response, { origin, approvedConnectOrigins = [] }) {
  if (response.status !== 200) throw new Error(`Staging shell returned HTTP ${response.status}, expected 200.`);
  if (response.redirected) throw new Error("Staging shell redirected; redirects are not followed by this verifier.");
  if (response.url && new URL(response.url).origin !== origin) throw new Error("Staging shell response origin does not match the approved origin.");

  const csp = parseCsp(requiredHeader(response.headers, "content-security-policy"));
  const exactPolicies = {
    "default-src": ["'self'"],
    "base-uri": ["'self'"],
    "object-src": ["'none'"],
    "frame-ancestors": ["'none'"],
    "form-action": ["'self'"],
    "script-src": ["'self'"],
    "style-src": ["'self'"],
    "img-src": ["'self'", "data:"],
    "font-src": ["'self'"],
    "worker-src": ["'self'"],
    "manifest-src": ["'self'"],
  };
  for (const [directive, expected] of Object.entries(exactPolicies)) {
    if (!sourceListMatches(csp.get(directive), expected)) {
      throw new Error(`CSP ${directive} must use its approved source list.`);
    }
  }
  const effectiveScriptStyle = [
    ["script-src-elem", csp.get("script-src-elem") ?? csp.get("script-src")],
    ["script-src-attr", csp.get("script-src-attr") ?? csp.get("script-src")],
    ["style-src-elem", csp.get("style-src-elem") ?? csp.get("style-src")],
    ["style-src-attr", csp.get("style-src-attr") ?? csp.get("style-src")],
  ];
  for (const [directive, sources] of effectiveScriptStyle) {
    const isSelfOnly = sources?.length === 1 && sources[0] === "'self'";
    const blocksAll = sources?.length === 0 || (sources?.length === 1 && sources[0] === "'none'");
    if (!isSelfOnly && !blocksAll) throw new Error(`CSP ${directive} must inherit or narrow the 'self'-only policy.`);
  }
  for (const directive of ["frame-src", "child-src", "media-src", "prefetch-src", "navigate-to"]) {
    if (!csp.has(directive)) continue;
    const sources = csp.get(directive);
    const isSelfOnly = sources?.length === 1 && sources[0] === "'self'";
    const blocksAll = sources?.length === 0 || (sources?.length === 1 && sources[0] === "'none'");
    if (!isSelfOnly && !blocksAll) throw new Error(`CSP ${directive} must allow only 'self' or a stricter policy.`);
  }
  const connectSources = csp.get("connect-src");
  if (!connectSources?.includes("'self'") || new Set(connectSources).size !== connectSources.length) {
    throw new Error("CSP connect-src must include 'self' exactly once.");
  }
  const approvedConnect = new Set(approvedConnectOrigins);
  for (const source of connectSources) {
    if (source === "'self'") continue;
    let sourceOrigin;
    try { sourceOrigin = new URL(source).origin; }
    catch { throw new Error("CSP connect-src includes a non-origin source outside the approved same-origin policy."); }
    if (sourceOrigin !== source) throw new Error("CSP connect-src entries must be exact HTTPS origins.");
    if (!approvedConnect.has(sourceOrigin)) throw new Error("CSP connect-src includes an origin absent from CHAI_STAGING_APPROVED_CONNECT_ORIGINS.");
  }

  if (requiredHeader(response.headers, "x-content-type-options").toLowerCase() !== "nosniff") throw new Error("X-Content-Type-Options must be nosniff.");
  if (requiredHeader(response.headers, "x-frame-options").toLowerCase() !== "deny") throw new Error("X-Frame-Options must be DENY.");
  const referrer = requiredHeader(response.headers, "referrer-policy").toLowerCase();
  if (!new Set(["no-referrer", "strict-origin-when-cross-origin"]).has(referrer)) throw new Error("Referrer-Policy is weaker than the approved minimum.");
  const hsts = requiredHeader(response.headers, "strict-transport-security");
  const maxAge = Number(/(?:^|;)\s*max-age=(\d+)/i.exec(hsts)?.[1] ?? 0);
  if (maxAge < 31_536_000) throw new Error("Strict-Transport-Security must set max-age of at least one year.");
  if (requiredHeader(response.headers, "cross-origin-opener-policy").toLowerCase() !== "same-origin") throw new Error("Cross-Origin-Opener-Policy must be same-origin.");
  if (requiredHeader(response.headers, "cross-origin-resource-policy").toLowerCase() !== "same-origin") throw new Error("Cross-Origin-Resource-Policy must be same-origin.");
  const permissions = requiredHeader(response.headers, "permissions-policy").toLowerCase();
  for (const feature of ["camera", "microphone", "geolocation"]) {
    if (!new RegExp(`(?:^|,)\\s*${feature}=\\(\\)`).test(permissions)) throw new Error(`Permissions-Policy must disable ${feature}.`);
  }
  return { result: "PASS", checkedHeaders: 8, origin };
}
