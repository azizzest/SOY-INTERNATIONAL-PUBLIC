import assert from 'node:assert/strict';
import test from 'node:test';
import { derivePassword, mergeProgress, normalizeEmail, requireCsrf, sameOrigin, secureCookie, validateRegistration } from '../src/index.js';

test('registration requires exact legal versions and explicit terms acceptance', () => {
  const base = { email: ' Student@Example.com ', password: 'A secure password 123', displayName: '', ageConfirmed: true, termsAccepted: false, privacyAcknowledged: true, termsVersion: 'v1', privacyVersion: 'v1' };
  assert.equal(normalizeEmail(base.email), 'student@example.com');
  assert.deepEqual(validateRegistration(base, 'v1', 'v1'), ['terms_required']);
  assert.deepEqual(validateRegistration({ ...base, termsAccepted: true }, 'v2', 'v1'), ['terms_version_required']);
  assert.deepEqual(validateRegistration({ ...base, termsAccepted: true }, 'v1', 'v1'), []);
});

test('registration requires affirmative age confirmation', () => {
  const valid = { email: 'student@example.com', password: 'A secure password 123', ageConfirmed: true, termsAccepted: true, privacyAcknowledged: true, termsVersion: 'v1', privacyVersion: 'v1' };
  assert.deepEqual(validateRegistration({ ...valid, ageConfirmed: false }, 'v1', 'v1'), ['age_confirmation_required']);
  assert.deepEqual(validateRegistration({ ...valid, ageConfirmed: undefined }, 'v1', 'v1'), ['age_confirmation_required']);
  assert.deepEqual(validateRegistration(valid, 'v1', 'v1'), []);
});

test('progress merge never silently overwrites newer or mismatched revisions', () => {
  assert.deepEqual(mergeProgress(null, { updated_at: 10 }), { status: 'accepted', revision: 1 });
  assert.equal(mergeProgress({ revision: 2, updated_at: 20 }, { expected_revision: 1, updated_at: 30 }).status, 'conflict');
  assert.equal(mergeProgress({ revision: 2, updated_at: 20 }, { expected_revision: 2, updated_at: 20 }).reason, 'server_newer');
  assert.equal(mergeProgress({ revision: 2, updated_at: 20 }, { expected_revision: 2, updated_at: 30 }).revision, 3);
});

test('session cookie is protected against JavaScript access and cross-site requests', () => {
  const cookie = secureCookie('opaque-token');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Lax/);
});

test('staging PBKDF2 override remains deterministic at the Workers-supported ceiling', async () => {
  const first = await derivePassword('A secure password 123', 'AAAAAAAAAAAAAAAAAAAAAA', 100000);
  const second = await derivePassword('A secure password 123', 'AAAAAAAAAAAAAAAAAAAAAA', 100000);
  assert.equal(first, second);
  assert.equal(first.length, 43);
});

test('state-changing requests require Origin or same-site Fetch Metadata', () => {
  const env = { WEB_ORIGIN: 'https://beta.test' };
  assert.equal(sameOrigin(new Request('https://api.test/api/v1/auth/login', { method: 'POST' }), env), false);
  assert.equal(sameOrigin(new Request('https://api.test/api/v1/auth/login', { method: 'POST', headers: { Origin: 'https://evil.test' } }), env), false);
  assert.equal(sameOrigin(new Request('https://api.test/api/v1/auth/login', { method: 'POST', headers: { 'Sec-Fetch-Site': 'cross-site' } }), env), false);
  assert.equal(sameOrigin(new Request('https://api.test/api/v1/auth/login', { method: 'POST', headers: { 'Sec-Fetch-Site': 'same-origin' } }), env), true);
  assert.equal(sameOrigin(new Request('https://api.test/api/v1/auth/login', { method: 'POST', headers: { Origin: 'https://beta.test' } }), env), true);
});

test('admin origin is restricted to admin API routes', () => {
  const env = { WEB_ORIGIN: 'https://soyint.test', ADMIN_ORIGIN: 'https://admin.soyint.test' };
  assert.equal(sameOrigin(new Request('https://api.test/api/v1/admin/login', { method: 'POST', headers: { Origin: env.ADMIN_ORIGIN } }), env), true);
  assert.equal(sameOrigin(new Request('https://api.test/api/v1/auth/login', { method: 'POST', headers: { Origin: env.ADMIN_ORIGIN } }), env), false);
  assert.equal(sameOrigin(new Request('https://api.test/api/v1/admin/login', { method: 'POST', headers: { Origin: 'https://attacker.test' } }), env), false);
});

test('invalid CSRF tokens remain rejected', () => {
  const request = new Request('https://api.test/api/v1/me', { method: 'PUT', headers: { 'X-CSRF-Token': 'wrong' } });
  assert.equal(requireCsrf(request, { csrf_token: 'expected' }), false);
  assert.equal(requireCsrf(new Request('https://api.test/api/v1/me', { method: 'PUT', headers: { 'X-CSRF-Token': 'expected' } }), { csrf_token: 'expected' }), true);
});

