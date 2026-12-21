import assert from 'node:assert/strict';
import test from 'node:test';
import { fetch as workerFetch } from '../src/index.js';

const env = { REGISTRATION_ENABLED: 'false', LEGAL_APPROVED: 'false', WEB_ORIGIN: 'https://beta.test' };

test('health is cache-disabled and reports registration gate state', async () => {
  const response = await workerFetch(new Request('https://api.test/api/v1/health'), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { ok: true, service: 'soyint-account-api', registration_enabled: false, audio_enabled: false, listening_enabled: false, four_component_exams_enabled: false });
});

test('health only reports Listening enabled when both switches and the private bucket binding are present', async () => {
  const base = { AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', FOUR_COMPONENT_EXAMS_ENABLED: 'true', AUDIO: {} };
  let response = await workerFetch(new Request('https://api.test/api/v1/health'), base);
  let health = await response.json();
  assert.equal(health.listening_enabled, true);
  assert.equal(health.audio_enabled, true);
  assert.equal(health.four_component_exams_enabled, true);
  const withoutBucket = await workerFetch(new Request('https://api.test/api/v1/health'), { ...base, AUDIO: undefined });
  health = await withoutBucket.json();
  assert.equal(health.listening_enabled, false);
  assert.equal(health.audio_enabled, false);
  assert.equal(health.four_component_exams_enabled, false);
});

test('registration fails closed before legal, email, and secret gates are configured', async () => {
  const response = await workerFetch(new Request('https://api.test/api/v1/auth/register', { method: 'POST', headers: { Origin: 'https://beta.test', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'student@example.com', password: 'A secure password 123', termsAccepted: true, privacyAcknowledged: true }) }), env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'registration_disabled' });
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://beta.test');
});

test('state-changing auth requests without Origin are denied before the gate', async () => {
  const response = await workerFetch(new Request('https://api.test/api/v1/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'student@example.com', password: 'A secure password 123' }) }), env);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'origin_not_allowed' });
});

test('same-site Fetch Metadata preserves legitimate requests without Origin', async () => {
  const response = await workerFetch(new Request('https://api.test/api/v1/auth/register', { method: 'POST', headers: { 'Sec-Fetch-Site': 'same-origin', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'student@example.com', password: 'A secure password 123' }) }), env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'registration_disabled' });
});

test('registration fails closed when the rate-limit secret is missing', async () => {
  const response = await workerFetch(new Request('https://api.test/api/v1/auth/register', { method: 'POST', headers: { Origin: 'https://beta.test', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'student@example.com', password: 'A secure password 123', ageConfirmed: true, termsAccepted: true, privacyAcknowledged: true, termsVersion: 'v1', privacyVersion: 'v1' }) }), { REGISTRATION_ENABLED: 'true', LEGAL_APPROVED: 'true', TERMS_VERSION: 'v1', PRIVACY_VERSION: 'v1', EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 'test-only-key', EMAIL_FROM: 'SOY-INT <no-reply@soyint.org>', WEB_ORIGIN: 'https://beta.test' });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'rate_limit_unavailable' });
});

test('registration rejects an under-18 declaration before account lookup', async () => {
  const accountLookups=[];
  const DB={prepare(sql){if(!sql.includes('INSERT INTO rate_limits'))accountLookups.push(sql);return{bind(){return{first:async()=>({hit_count:1,window_start:Math.floor(Date.now()/1000)})}}};}};
  const response = await workerFetch(new Request('https://api.test/api/v1/auth/register', { method: 'POST', headers: { Origin: 'https://beta.test', 'CF-Connecting-IP':'203.0.113.88', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'student@example.com', password: 'A secure password 123', ageConfirmed: false, termsAccepted: true, privacyAcknowledged: true, termsVersion: 'v1', privacyVersion: 'v1' }) }), { DB, REGISTRATION_ENABLED: 'true', LEGAL_APPROVED: 'true', TERMS_VERSION: 'v1', PRIVACY_VERSION: 'v1', EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 'test-only-key', EMAIL_FROM: 'SOY-INT <no-reply@soyint.org>', RATE_LIMIT_SECRET: 'test-secret', WEB_ORIGIN: 'https://beta.test' });
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: 'invalid_registration', fields: ['age_confirmation_required'] });
  assert.deepEqual(accountLookups,[]);
});

test('cross-site Fetch Metadata without Origin is denied', async () => {
  const response = await workerFetch(new Request('https://api.test/api/v1/auth/login', { method: 'POST', headers: { 'Sec-Fetch-Site': 'cross-site', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'student@example.com', password: 'A secure password 123' }) }), env);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'origin_not_allowed' });
});

test('isolated mock email mode never opens registration', async () => {
  const response = await workerFetch(new Request('https://api.test/api/v1/auth/register', { method: 'POST', headers: { Origin: 'https://beta.test', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'student@example.com', password: 'A secure password 123', termsAccepted: true, privacyAcknowledged: true, termsVersion: 'v1', privacyVersion: 'v1' }) }), { REGISTRATION_ENABLED: 'true', LEGAL_APPROVED: 'true', TERMS_VERSION: 'v1', PRIVACY_VERSION: 'v1', EMAIL_PROVIDER: 'mock', WEB_ORIGIN: 'https://beta.test' });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'registration_disabled' });
});

test('cross-origin requests are rejected before any database access', async () => {
  const response = await workerFetch(new Request('https://api.test/api/v1/health', { headers: { Origin: 'https://evil.example' } }), env);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'origin_not_allowed' });
});

