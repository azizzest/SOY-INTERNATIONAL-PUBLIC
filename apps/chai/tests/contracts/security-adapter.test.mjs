import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createSecurityHarness } from "./security-adapter.mjs";

let harness;
const fixture = JSON.parse(await readFile(resolve("tests/security/fixtures/synthetic.json"), "utf8"));
const cookie = `soyint_session=${fixture.sessions[0].token}`;
const origin = fixture.approvedOrigins[0];

before(async () => { harness = await createSecurityHarness({ fixture, now: fixture.clock.now }); });
after(async () => { await harness?.close(); });

test("protected mutations fail closed without CSRF before any request leaves the API client", async () => {
  const beforeRequests = harness.capturedNetworkRequests().length;
  const result = await harness.request({ method: "PUT", path: "/api/v1/me", origin, cookie, body: { language: "ru" } });
  assert.equal(result.status, 403);
  assert.equal(harness.capturedNetworkRequests().length, beforeRequests);
});

test("permitted requests use credentials, no-store and memory-supplied CSRF without setting Origin", async () => {
  await harness.request({ method: "PUT", path: "/api/v1/me", origin, cookie, headers: { "x-csrf-token": fixture.sessions[0].csrf }, body: { language: "ru" } });
  const request = harness.capturedNetworkRequests().at(-1);
  assert.equal(request.credentials, "include");
  assert.equal(request.cache, "no-store");
  assert.equal(request.headers["x-csrf-token"], "[REDACTED]");
  assert.equal("origin" in request.headers, false);
  assert.equal(JSON.stringify(harness.capturedNetworkRequests()).includes(fixture.sessions[0].csrf), false);
});

test("login response exposes cookie attributes while captured telemetry redacts session values", async () => {
  const result = await harness.request({ method: "POST", path: "/api/v1/auth/login", origin, body: { email: "learner-a@example.invalid", password: fixture.sessions[0].token } });
  assert.equal(result.status, 200);
  assert.match(result.headers["set-cookie"], /soyint_session=\[REDACTED\].*HttpOnly.*Secure.*SameSite=Lax/);
  const serializedRequests = JSON.stringify(harness.capturedNetworkRequests());
  assert.equal(serializedRequests.includes(fixture.sessions[0].token), false);
  assert.equal(serializedRequests.includes("learner-a@example.invalid"), false);
});

test("synthetic origin, Fetch Metadata and expired-session guards deny the hostile request matrix", async () => {
  const hostileOrigin = await harness.request({ method: "GET", path: "/api/v1/me", origin: "https://attacker.invalid", cookie });
  assert.equal(hostileOrigin.status, 403);
  const crossSite = await harness.request({ method: "PUT", path: "/api/v1/me", origin, headers: { "sec-fetch-site": "cross-site", "x-csrf-token": fixture.sessions[0].csrf }, cookie, body: { language: "ru" } });
  assert.equal(crossSite.status, 403);
  const expired = await harness.request({ method: "GET", path: "/api/v1/me", origin, cookie: `soyint_session=${fixture.sessions[2].token}` });
  assert.equal(expired.status, 401);
});

test("actual shared React components keep hostile text inert and reject executable URLs", async () => {
  const hostile = '<img src=x onerror="window.__xss=1">';
  const generic = await harness.render({ user: { display_name: hostile }, params: { href: "javascript:alert(1)" } });
  assert.equal(generic.html.includes("<img"), false);
  assert.match(generic.html, /&lt;img/);
  assert.equal(generic.html.includes("javascript:"), false);
  const legal = await harness.render({ route: "legal", params: { terms: hostile } });
  assert.equal(legal.html.includes("<img"), false);
  assert.match(legal.html, /&lt;img/);
  const support = await harness.render({ route: "support", params: { href: "data:text/html,bad" } });
  assert.equal(support.html.includes('href="data:'), false);
});

test("public artifact inventory is limited to the local built shell", async () => {
  const files = await harness.publicArtifactFiles();
  assert.ok(files.some((file) => file.path === "dist/index.html"));
  assert.ok(files.some((file) => file.path === "dist/sw.js"));
  assert.equal(files.some((file) => file.path.endsWith(".map")), false);
  assert.equal(files.some((file) => /(?:^|\/)\.env(?:\.|$)|\.(?:pem|key)$/.test(file.path)), false);
});

test("browser referrers never expose one-time reset URLs", async () => {
  const headers = await readFile(resolve("public/_headers"), "utf8");
  assert.match(headers, /^\s*Referrer-Policy:\s*no-referrer\s*$/m);
});
