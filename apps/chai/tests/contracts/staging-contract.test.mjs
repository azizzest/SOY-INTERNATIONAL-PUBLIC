import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { readStagingConfig, verifyDeployedHeaders } from "./staging-contract.mjs";

const baseEnv = {
  CHAI_STAGING_ENVIRONMENT: "staging",
  CHAI_STAGING_APPROVAL_REF: "synthetic-approval-reference",
  CHAI_STAGING_ORIGIN: "https://chai-preview.example.test",
};

const strictCsp = "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'";

function cspWithDirective(directive, sources) {
  const directives = strictCsp.split(";").map((part) => part.trim())
    .filter((part) => part.split(/\s+/, 1)[0].toLowerCase() !== directive.toLowerCase());
  directives.push(`${directive}${sources ? ` ${sources}` : ""}`);
  return directives.join("; ");
}

function cspWithOverrides(overrides) {
  return Object.entries(overrides).reduce((policy, [directive, sources]) => {
    const directives = policy.split(";").map((part) => part.trim());
    directives.push(`${directive}${sources ? ` ${sources}` : ""}`);
    return directives.join("; ");
  }, strictCsp);
}

function response(overrides = {}, status = 200) {
  return new Response("synthetic shell", { status, headers: {
    "content-security-policy": strictCsp,
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
    "strict-transport-security": "max-age=31536000",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
    ...overrides,
  } });
}

test("staging config fails closed without explicit environment approval and exact HTTPS origin", () => {
  assert.throws(() => readStagingConfig({}), /CHAI_STAGING_ENVIRONMENT/);
  assert.throws(() => readStagingConfig({ ...baseEnv, CHAI_STAGING_APPROVAL_REF: "" }), /APPROVAL_REF/);
  assert.throws(() => readStagingConfig({ ...baseEnv, CHAI_STAGING_ORIGIN: "http://localhost:8788" }), /exact HTTPS origin/);
  const blockedHosts = [
    "soyint.org", "www.soyint.org", "api.soyint.org", "preview.soyint.org",
    "soyint.org.", "www.soyint.org.", "api.soyint.org.", "preview.soyint.org.",
  ];
  for (const host of blockedHosts) {
    assert.throws(() => readStagingConfig({ ...baseEnv, CHAI_STAGING_ORIGIN: `https://${host}` }), /SOY production|trailing-dot hostname/, `staging origin must reject ${host}`);
    assert.throws(() => readStagingConfig({ ...baseEnv, CHAI_STAGING_APPROVED_CONNECT_ORIGINS: `https://${host}` }), /SOY production|trailing-dot hostname/, `connect origin must reject ${host}`);
  }
  assert.deepEqual(readStagingConfig(baseEnv), { origin: baseEnv.CHAI_STAGING_ORIGIN, approvedConnectOrigins: [] });
});

test("authenticated staging config requires a separately acknowledged run and credential pair without returning credentials", () => {
  assert.throws(() => readStagingConfig(baseEnv, { authenticated: true }), /CHAI_STAGING_AUTHORIZED=YES/);
  assert.throws(() => readStagingConfig({ ...baseEnv, CHAI_STAGING_AUTHORIZED: "YES", CHAI_STAGING_EMAIL: "test@example.test" }, { authenticated: true }), /EMAIL and CHAI_STAGING_PASSWORD/);
  assert.deepEqual(readStagingConfig({ ...baseEnv, CHAI_STAGING_AUTHORIZED: "YES", CHAI_STAGING_EMAIL: "test@example.test", CHAI_STAGING_PASSWORD: "synthetic-only" }, { authenticated: true }), {
    origin: baseEnv.CHAI_STAGING_ORIGIN, approvedConnectOrigins: [],
  });
});

test("deployed header verifier accepts the current strict Pages policy without network access", () => {
  const result = verifyDeployedHeaders(response(), { origin: baseEnv.CHAI_STAGING_ORIGIN });
  assert.deepEqual(result, { result: "PASS", checkedHeaders: 8, origin: baseEnv.CHAI_STAGING_ORIGIN });
});

test("offline verifier baseline matches the committed Cloudflare Pages CSP", async () => {
  const headersFile = await readFile(new URL("../../public/_headers", import.meta.url), "utf8");
  const configuredPolicies = [...headersFile.matchAll(/^\s*Content-Security-Policy:\s*(.+)$/gim)]
    .map((match) => match[1].trim());
  assert.ok(configuredPolicies.length > 0, "at least one committed CSP declaration must exist");
  assert.deepEqual(configuredPolicies, configuredPolicies.map(() => strictCsp));
});

test("deployed header verifier rejects redirects, missing headers, permissive CSP and unapproved API origins", () => {
  assert.throws(() => verifyDeployedHeaders(response({}, 302), { origin: baseEnv.CHAI_STAGING_ORIGIN }), /HTTP 302/);
  assert.throws(() => verifyDeployedHeaders(response({ "x-content-type-options": "" }), { origin: baseEnv.CHAI_STAGING_ORIGIN }), /Missing deployed response header/);
  const unapprovedConnect = cspWithDirective("connect-src", "'self' https://api.example.test");
  assert.throws(() => verifyDeployedHeaders(response({ "content-security-policy": unapprovedConnect }), { origin: baseEnv.CHAI_STAGING_ORIGIN }), /absent from CHAI_STAGING_APPROVED_CONNECT_ORIGINS/);
  assert.doesNotThrow(() => verifyDeployedHeaders(response({ "content-security-policy": unapprovedConnect }), { origin: baseEnv.CHAI_STAGING_ORIGIN, approvedConnectOrigins: ["https://api.example.test"] }));
});

test("effective script and style policies reject extra sources and CSP3 directive overrides", () => {
  const cases = [
    ["script-src", "'self' https://evil.example"],
    ["script-src", "*"],
    ["script-src", "data:"],
    ["script-src-elem", "https://evil.example"],
    ["script-src-attr", "'unsafe-inline'"],
    ["style-src", "'self' https://evil.example"],
    ["style-src", "*"],
    ["style-src", "data:"],
    ["style-src-elem", "https://evil.example"],
    ["style-src-attr", "'unsafe-inline'"],
  ];
  for (const [directive, sources] of cases) {
    const policy = ["script-src", "style-src"].includes(directive)
      ? cspWithDirective(directive, sources)
      : cspWithOverrides({ [directive]: sources });
    assert.throws(
      () => verifyDeployedHeaders(response({ "content-security-policy": policy }), { origin: baseEnv.CHAI_STAGING_ORIGIN }),
      /CSP/,
      `expected rejection for ${directive} ${sources}`,
    );
  }
  const blockedInlineOverrides = cspWithOverrides({ "script-src-attr": "'none'", "style-src-attr": "'none'" });
  assert.doesNotThrow(() => verifyDeployedHeaders(response({ "content-security-policy": blockedInlineOverrides }), { origin: baseEnv.CHAI_STAGING_ORIGIN }));
});

test("all other resource directives reject unapproved source-list expansion", () => {
  const cases = [
    ["default-src", "'self' https://evil.example"],
    ["base-uri", "'self' https://evil.example"],
    ["object-src", "'none' https://evil.example"],
    ["frame-ancestors", "'none' https://evil.example"],
    ["form-action", "'self' https://evil.example"],
    ["img-src", "'self' data: https://evil.example"],
    ["img-src", "*"],
    ["font-src", "'self' https://evil.example"],
    ["worker-src", "'self' https://evil.example"],
    ["manifest-src", "'self' https://evil.example"],
    ["frame-src", "https://evil.example"],
    ["child-src", "*"],
    ["media-src", "data:"],
    ["prefetch-src", "https://evil.example"],
    ["navigate-to", "https://evil.example"],
  ];
  for (const [directive, sources] of cases) {
    const policy = cspWithDirective(directive, sources);
    assert.throws(
      () => verifyDeployedHeaders(response({ "content-security-policy": policy }), { origin: baseEnv.CHAI_STAGING_ORIGIN }),
      /CSP/,
      `expected rejection for ${directive} ${sources}`,
    );
  }
});
