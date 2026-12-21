import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fetch as workerFetch } from '../src/index.js';
import { adminDigest, adminRoleAllows, adminTotpCode, hashAdminPassword, verifyAdminPassword, verifyAdminTotp } from '../src/admin.js';

class D1Statement {
  constructor(db, sql, values = []) { this.db = db; this.sql = sql; this.values = values; }
  bind(...values) { this.values = values; return this; }
  first() { return this.db.sqlite.prepare(this.sql).get(...this.values) || null; }
  all() { return { results: this.db.sqlite.prepare(this.sql).all(...this.values) }; }
  run() { const result = this.db.sqlite.prepare(this.sql).run(...this.values); return { meta: { changes: Number(result.changes) } }; }
}
class TestD1 {
  constructor() { this.sqlite = new DatabaseSync(':memory:'); }
  prepare(sql) { return new D1Statement(this, sql); }
  batch(statements) {
    this.sqlite.exec('BEGIN');
    try { const result = statements.map(statement => statement.run()); this.sqlite.exec('COMMIT'); return result; }
    catch (error) { this.sqlite.exec('ROLLBACK'); throw error; }
  }
  migrate() {
    for (const file of ['0001_initial.sql', '0002_admin_auth.sql', '0003_admin_management.sql', '0004_private_curriculum.sql', '0005_admin_private_documents.sql', '0006_university_catalog.sql', '0007_university_public_filters.sql', '0008_university_admissions_costs.sql', '0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql','0011_learner_onboarding_placement.sql','0012_course_certificates.sql','0013_official_certification_standard.sql','0037_synthetic_qa_learners.sql']) {
      this.sqlite.exec(readFileSync(resolve('migrations', file), 'utf8'));
    }
  }
}

const origin = 'https://soyint.test';
const bootstrapToken = 'b'.repeat(64);
const env = () => ({ DB: new TestD1(), WEB_ORIGIN: origin, REGISTRATION_ENABLED: 'false', LEGAL_APPROVED: 'false',
  RATE_LIMIT_SECRET: 'r'.repeat(64), ADMIN_MFA_ENCRYPTION_KEY: 'a'.repeat(64), ADMIN_BOOTSTRAP_TOKEN: bootstrapToken });
function req(path, method = 'GET', body, headers = {}) {
  return new Request(`${origin}${path}`, { method, headers: { Origin: origin, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
}

async function createFounderSession(bindings, email = 'qa-founder@example.invalid') {
  const start = await workerFetch(req('/api/v1/admin/bootstrap/start', 'POST', {
    email, password: 'a unique and strong founder passphrase'
  }, { 'X-Admin-Bootstrap-Token': bootstrapToken }), bindings);
  assert.equal(start.status, 200);
  const setup = await start.json();
  const complete = await workerFetch(req('/api/v1/admin/bootstrap/complete', 'POST', {
    email, mfa_code: await adminTotpCode(setup.totp_secret)
  }, { 'X-Admin-Bootstrap-Token': bootstrapToken }), bindings);
  assert.equal(complete.status, 200);
  const login = await workerFetch(req('/api/v1/admin/login', 'POST', {
    email, password: 'a unique and strong founder passphrase',
    mfa_code: await adminTotpCode(setup.totp_secret, Date.now() + 30000)
  }), bindings);
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const session = await workerFetch(req('/api/v1/admin/session', 'GET', null, { Cookie: cookie }), bindings);
  const sessionBody = await session.json();
  assert.equal(sessionBody.role, 'Founder');
  return { cookie, csrf: sessionBody.csrf_token };
}

test('admin roles are enforced by privilege level', () => {
  assert.equal(adminRoleAllows('Founder', 'Admin'), true);
  assert.equal(adminRoleAllows('Editor', 'Viewer'), true);
  assert.equal(adminRoleAllows('Viewer', 'Admin'), false);
  assert.equal(adminRoleAllows('unknown', 'Viewer'), false);
});

test('admin passwords use salted PBKDF2 and enforce length at setup', async () => {
  await assert.rejects(hashAdminPassword('short'), /password_policy/);
  const record = await hashAdminPassword('a unique and strong founder passphrase');
  assert.notEqual(record.salt, '');
  assert.equal(await verifyAdminPassword('a unique and strong founder passphrase', record.salt, record.hash), true);
  assert.equal(await verifyAdminPassword('incorrect passphrase', record.salt, record.hash), false);
});

test('admin request parser cancels streamed bodies over its byte cap', async () => {
  const bindings = env(); bindings.DB.migrate(); let canceled = false;
  const request = new Request(`${origin}/api/v1/admin/login`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.90' },
    body: new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(16001)); },
      cancel() { canceled = true; },
    }, { highWaterMark: 0 }),
    duplex: 'half',
  });
  const response = await workerFetch(request, bindings);
  assert.equal(response.status, 400);
  assert.equal(canceled, true);
  bindings.DB.sqlite.close();
});

test('TOTP validates current code and rejects replayed counters', async () => {
  const secret = Array.from(randomBytes(32), byte => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[byte % 32]).join('');
  const at = 1_700_000_000_000;
  const code = await adminTotpCode(secret, at);
  const counter = await verifyAdminTotp(secret, code, -1, at);
  assert.equal(counter, Math.floor(at / 30000));
  assert.equal(await verifyAdminTotp(secret, code, counter, at), null);
  assert.equal(await verifyAdminTotp(secret, 'bad-code', -1, at), null);
});

test('Founder bootstrap requires one-time secret, activates MFA, and gates admin APIs', async () => {
  const bindings = env(); bindings.DB.migrate();
  const start = await workerFetch(req('/api/v1/admin/bootstrap/start', 'POST', {
    email: 'founder@example.invalid', password: 'a unique and strong founder passphrase'
  }, { 'X-Admin-Bootstrap-Token': bootstrapToken }), bindings);
  assert.equal(start.status, 200);
  const setup = await start.json();
  assert.match(setup.totp_secret, /^[A-Z2-7]{32}$/);
  assert.match(setup.provisioning_uri, /^otpauth:\/\/totp\//);
  const resumedStart = await workerFetch(req('/api/v1/admin/bootstrap/start', 'POST', {
    email: setup.email, password: 'a unique and strong founder passphrase'
  }, { 'X-Admin-Bootstrap-Token': bootstrapToken }), bindings);
  assert.equal(resumedStart.status, 200);
  assert.equal((await resumedStart.json()).totp_secret, setup.totp_secret);

  const badComplete = await workerFetch(req('/api/v1/admin/bootstrap/complete', 'POST', { email: setup.email, mfa_code: 'bad' }, { 'X-Admin-Bootstrap-Token': bootstrapToken }), bindings);
  assert.equal(badComplete.status, 401);
  const code = await adminTotpCode(setup.totp_secret);
  const complete = await workerFetch(req('/api/v1/admin/bootstrap/complete', 'POST', { email: setup.email, mfa_code: code }, { 'X-Admin-Bootstrap-Token': bootstrapToken }), bindings);
  assert.equal(complete.status, 200);
  const recovery = await complete.json();
  assert.equal(recovery.recovery_codes.length, 10);
  assert.equal('totp_secret' in recovery, false);

  const repeatedBootstrap = await workerFetch(req('/api/v1/admin/bootstrap/start', 'POST', {
    email: 'another@example.invalid', password: 'a unique and strong founder passphrase'
  }, { 'X-Admin-Bootstrap-Token': bootstrapToken }), bindings);
  assert.equal(repeatedBootstrap.status, 409);

  const noMfa = await workerFetch(req('/api/v1/admin/login', 'POST', { email: setup.email, password: 'a unique and strong founder passphrase' }), bindings);
  assert.equal(noMfa.status, 401);
  const loginCode = await adminTotpCode(setup.totp_secret, Date.now() + 30000);
  const login = await workerFetch(req('/api/v1/admin/login', 'POST', { email: setup.email, password: 'a unique and strong founder passphrase', mfa_code: loginCode }), bindings);
  assert.equal(login.status, 200);
  assert.equal(login.headers.get('cache-control'), 'no-store');
  const cookieHeader = login.headers.get('set-cookie');
  assert.match(cookieHeader, /HttpOnly; Secure; SameSite=Strict/);
  assert.match(cookieHeader, /Path=\/api\/v1\/admin/);
  const cookie = cookieHeader.split(';')[0];
  const session = await workerFetch(req('/api/v1/admin/session', 'GET', null, { Cookie: cookie }), bindings);
  assert.equal(session.status, 200);
  const sessionData = await session.json();
  assert.equal(sessionData.role, 'Founder');
  assert.equal(sessionData.email, setup.email);
  assert.ok(sessionData.csrf_token);

  const viewerId = 'viewer-test-id'; const viewerToken = 'opaque-viewer-session-token';
  const viewerPassword = await hashAdminPassword('a unique viewer passphrase');
  bindings.DB.sqlite.prepare(`INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,mfa_enabled,last_totp_counter,active,created_at,updated_at)
    VALUES(?,?,?,?,'Viewer','encrypted-test-value',1,-1,1,?,?)`).run(viewerId, 'viewer@example.invalid', viewerPassword.hash, viewerPassword.salt, Math.floor(Date.now()/1000), Math.floor(Date.now()/1000));
  bindings.DB.sqlite.prepare('INSERT INTO admin_sessions(session_hash,admin_id,csrf_token,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)')
    .run(await adminDigest(viewerToken), viewerId, 'viewer-csrf', Math.floor(Date.now()/1000), Math.floor(Date.now()/1000)+600, Math.floor(Date.now()/1000));
  const viewerAudit = await workerFetch(req('/api/v1/admin/audit', 'GET', null, { Cookie: `soyint_admin=${viewerToken}` }), bindings);
  assert.equal(viewerAudit.status, 403);
  const expiredToken = 'expired-admin-session-token';
  bindings.DB.sqlite.prepare('INSERT INTO admin_sessions(session_hash,admin_id,csrf_token,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)')
    .run(await adminDigest(expiredToken), viewerId, 'old-csrf', 1, 2, 1);
  const expired = await workerFetch(req('/api/v1/admin/session', 'GET', null, { Cookie: `soyint_admin=${expiredToken}` }), bindings);
  assert.equal(expired.status, 401);

  const replay = await workerFetch(req('/api/v1/admin/login', 'POST', { email: setup.email, password: 'a unique and strong founder passphrase', mfa_code: loginCode }), bindings);
  assert.equal(replay.status, 401);
  const deniedLogout = await workerFetch(req('/api/v1/admin/logout', 'POST', {}, { Cookie: cookie }), bindings);
  assert.equal(deniedLogout.status, 403);
  const audit = await workerFetch(req('/api/v1/admin/audit', 'GET', null, { Cookie: cookie }), bindings);
  assert.equal(audit.status, 200);
  assert.ok((await audit.json()).entries.length >= 2);

  const logout = await workerFetch(req('/api/v1/admin/logout', 'POST', {}, { Cookie: cookie, 'X-CSRF-Token': sessionData.csrf_token }), bindings);
  assert.equal(logout.status, 200);
  const afterLogout = await workerFetch(req('/api/v1/admin/session', 'GET', null, { Cookie: cookie }), bindings);
  assert.equal(afterLogout.status, 401);

  const recoveryLogin = await workerFetch(req('/api/v1/admin/login', 'POST', { email: setup.email, password: 'a unique and strong founder passphrase', recovery_code: recovery.recovery_codes[0] }), bindings);
  assert.equal(recoveryLogin.status, 200);
  const consumedAgain = await workerFetch(req('/api/v1/admin/login', 'POST', { email: setup.email, password: 'a unique and strong founder passphrase', recovery_code: recovery.recovery_codes[0] }), bindings);
  assert.equal(consumedAgain.status, 401);
});

test('admin access fails closed when rate-limit configuration is absent', async () => {
  const bindings = env(); bindings.DB.migrate(); delete bindings.RATE_LIMIT_SECRET;
  const response = await workerFetch(req('/api/v1/admin/login', 'POST', { email: 'founder@example.invalid', password: 'some password 1234', mfa_code: '123456' }), bindings);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'admin_security_configuration_unavailable' });
});

test('anonymous requests cannot read admin sessions, audit logs, or data routes', async () => {
  const bindings = env(); bindings.DB.migrate();
  for (const path of ['/api/v1/admin/session', '/api/v1/admin/audit', '/api/v1/admin/users']) {
    const response = await workerFetch(req(path), bindings);
    assert.equal(response.status, 401, path);
    assert.deepEqual(await response.json(), { error: 'authentication_required' }, path);
  }
  const mutation = await workerFetch(req('/api/v1/admin/users', 'POST', { email: 'attacker@example.invalid', role: 'Founder' }), bindings);
  assert.equal(mutation.status, 401);
});

test('admin login applies the configured IP rate limit', async () => {
  const bindings = env(); bindings.DB.migrate();
  for (let attempt = 0; attempt < 8; attempt++) {
    const response = await workerFetch(req('/api/v1/admin/login', 'POST', { email: 'unknown@example.invalid', password: 'incorrect passphrase', mfa_code: '123456' }), bindings);
    assert.equal(response.status, 401);
  }
  const limited = await workerFetch(req('/api/v1/admin/login', 'POST', { email: 'unknown@example.invalid', password: 'incorrect passphrase', mfa_code: '123456' }), bindings);
  assert.equal(limited.status, 429);
});

test('cross-site requests cannot use admin endpoints', async () => {
  const bindings = env(); bindings.DB.migrate();
  const response = await workerFetch(new Request(`${origin}/api/v1/admin/session`, { headers: { Origin: 'https://attacker.invalid' } }), bindings);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'origin_not_allowed' });
});

test('synthetic writing QA provisioning is Founder-MFA/CSRF gated, no-send, single-account, and owner-scoped', async () => {
  const bindings = env(); bindings.DB.migrate(); bindings.QA_SYNTHETIC_PROVISIONING_ENABLED = 'true';
  const untouchedAt = Math.floor(Date.now() / 1000);
  bindings.DB.sqlite.prepare(`INSERT INTO users(id,email,password_hash,password_salt,display_name,created_at,updated_at)
    VALUES('untouched-fixture','untouched@example.invalid','hash','salt','Unrelated synthetic fixture',?,?)`).run(untouchedAt, untouchedAt);
  bindings.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)')
    .run('untouched-session-hash', 'untouched-fixture', 'untouched-csrf', untouchedAt + 3600, untouchedAt, untouchedAt);
  const founder = await createFounderSession(bindings);
  const path = '/api/v1/admin/qa/synthetic-learners';
  const body = { confirmation: 'PROVISION ONE SYNTHETIC WRITING QA LEARNER' };
  const viewerPassword = await hashAdminPassword('a unique synthetic viewer passphrase');
  const at = Math.floor(Date.now() / 1000);
  bindings.DB.sqlite.prepare(`INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,mfa_enabled,last_totp_counter,active,created_at,updated_at)
    VALUES('viewer-qa','viewer-qa@example.invalid',?,?,'Viewer','synthetic-ciphertext',1,-1,1,?,?)`).run(viewerPassword.hash, viewerPassword.salt, at, at);
  bindings.DB.sqlite.prepare('INSERT INTO admin_sessions(session_hash,admin_id,csrf_token,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)')
    .run(await adminDigest('viewer-qa-session-token'), 'viewer-qa', 'viewer-qa-csrf', at, at + 3600, at);

  const viewerDenied = await workerFetch(req(path, 'POST', body, {
    Cookie: 'soyint_admin=viewer-qa-session-token', 'X-CSRF-Token': 'viewer-qa-csrf', 'CF-Connecting-IP': '192.0.2.12'
  }), bindings);
  assert.equal(viewerDenied.status, 403);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM users WHERE synthetic_qa=1').get().n, 0);
  const noCsrf = await workerFetch(req(path, 'POST', body, { Cookie: founder.cookie, 'CF-Connecting-IP': '192.0.2.11' }), bindings);
  assert.equal(noCsrf.status, 403);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);

  const noTrustedIp = await workerFetch(req(path, 'POST', body, { Cookie: founder.cookie, 'X-CSRF-Token': founder.csrf }), bindings);
  assert.equal(noTrustedIp.status, 503);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);

  const headers = { Cookie: founder.cookie, 'X-CSRF-Token': founder.csrf, 'CF-Connecting-IP': '192.0.2.11' };
  const provision = await workerFetch(req(path, 'POST', body, headers), bindings);
  assert.equal(provision.status, 201);
  assert.equal(provision.headers.get('cache-control'), 'no-store');
  const qaCookieHeader = provision.headers.get('set-cookie');
  assert.equal(/^soyint_qa_session=[A-Za-z0-9_-]{43}; Max-Age=3600; Domain=soyint\.org; Path=\/; HttpOnly; Secure; SameSite=Lax$/.test(qaCookieHeader), true);
  const provisioned = await provision.json();
  const id = provisioned.account_id;
  assert.equal(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id), true);
  assert.equal(provisioned.synthetic, true);
  assert.equal(provisioned.account_id, id);
  assert.equal('csrf_token' in provisioned, false);
  assert.equal('session_token' in provisioned, false);
  const user = bindings.DB.sqlite.prepare('SELECT id,email,verified_at,active,synthetic_qa FROM users WHERE id=?').get(id);
  assert.equal(user.email, `qa-writing-${id}@example.invalid`);
  assert.equal(user.verified_at > 0, true);
  assert.equal(user.active, 1);
  assert.equal(user.synthetic_qa, 1);
  const onboarding = bindings.DB.sqlite.prepare('SELECT status,current_level FROM learner_onboarding WHERE user_id=?').get(id);
  assert.equal(onboarding.status, 'pending');
  assert.equal(onboarding.current_level, 1);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM consents WHERE user_id=?').get(id).n, 0);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id=?').get(id).n, 1);
  assert.equal(bindings.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE user_id=? AND event='qa_synthetic_account_provisioned'").get(id).n, 1);
  assert.equal(bindings.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM admin_audit_events WHERE event='synthetic_qa_account_provisioned'").get().n, 1);
  const firstSessionToken = qaCookieHeader.split(';')[0].slice('soyint_qa_session='.length);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions WHERE token_hash=?').get(await adminDigest(firstSessionToken)).n, 1);

  const normalSessionToken = 'unrelated-normal-learner-session-token';
  bindings.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)')
    .run(await adminDigest(normalSessionToken), 'untouched-fixture', 'untouched-csrf', at + 3600, at, at);
  const qaMe = await workerFetch(req('/api/v1/me', 'GET', null, {
    Cookie: `soyint_qa_session=${firstSessionToken}; soyint_session=${normalSessionToken}`
  }), bindings);
  assert.equal(qaMe.status, 200);
  assert.equal((await qaMe.json()).user.email, `qa-writing-${id}@example.invalid`);
  bindings.DB.sqlite.prepare("UPDATE learner_onboarding SET status='completed',completed_at=? WHERE user_id=?").run(at, id);
  const qaWritingReference = await workerFetch(req('/hanzi-data/%E6%9D%AF.json', 'GET', null, {
    Cookie: `soyint_qa_session=${firstSessionToken}`, 'CF-Connecting-IP': '192.0.2.11'
  }), bindings);
  assert.equal(qaWritingReference.status, 200);
  assert.equal(qaWritingReference.headers.get('cache-control'), 'private, no-store');
  const nonSyntheticAsQa = await workerFetch(req('/api/v1/me', 'GET', null, {
    Cookie: `soyint_qa_session=${normalSessionToken}`
  }), bindings);
  assert.equal(nonSyntheticAsQa.status, 401);
  bindings.QA_SYNTHETIC_PROVISIONING_ENABLED = 'false';
  const disabledQaCookie = await workerFetch(req('/api/v1/me', 'GET', null, { Cookie: `soyint_qa_session=${firstSessionToken}` }), bindings);
  assert.equal(disabledQaCookie.status, 401);
  const unaffectedNormalCookie = await workerFetch(req('/api/v1/me', 'GET', null, { Cookie: `soyint_session=${normalSessionToken}` }), bindings);
  assert.equal(unaffectedNormalCookie.status, 200);
  assert.equal((await unaffectedNormalCookie.json()).user.id, 'untouched-fixture');
  bindings.QA_SYNTHETIC_PROVISIONING_ENABLED = 'true';

  const renewed = await workerFetch(req(path, 'POST', body, headers), bindings);
  assert.equal(renewed.status, 201);
  const renewedCookie = renewed.headers.get('set-cookie');
  const renewedToken = renewedCookie.split(';')[0].slice('soyint_qa_session='.length);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions WHERE token_hash=?').get(await adminDigest(firstSessionToken)).n, 0);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions WHERE token_hash=?').get(await adminDigest(renewedToken)).n, 1);
  assert.equal(bindings.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM admin_audit_events WHERE event='synthetic_qa_session_renewed'").get().n, 1);

  const duplicate = await workerFetch(req(path, 'POST', { ...body, request_id: 'c2f3655e-6cc7-4f8f-b4e9-6b5ee1e887fd' }, headers), bindings);
  assert.equal(duplicate.status, 409);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM users WHERE synthetic_qa=1 AND active=1').get().n, 1);

  const revokePath = `${path}/${id}`;
  const wrongConfirmation = await workerFetch(req(revokePath, 'DELETE', { confirmation: 'DELETE SYNTHETIC QA another-id' }, headers), bindings);
  assert.equal(wrongConfirmation.status, 422);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM users WHERE id=?').get(id).n, 1);
  const revoke = await workerFetch(req(revokePath, 'DELETE', { confirmation: `DELETE SYNTHETIC QA ${id}` }, headers), bindings);
  assert.equal(revoke.status, 200);
  assert.equal(revoke.headers.get('set-cookie'), 'soyint_qa_session=; Max-Age=0; Domain=soyint.org; Path=/; HttpOnly; Secure; SameSite=Lax');
  assert.deepEqual(await revoke.json(), { ok: true, deleted: true, account_id: id });
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM users WHERE id=?').get(id).n, 0);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id=?').get(id).n, 0);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM users WHERE id=?').get('untouched-fixture').n, 1);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id=?').get('untouched-fixture').n, 2);
  assert.equal(bindings.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM admin_audit_events WHERE event='synthetic_qa_account_deleted'").get().n, 1);
  bindings.DB.sqlite.close();
});

test('synthetic writing QA route is disabled unless its explicit flag is enabled', async () => {
  const bindings = env(); bindings.DB.migrate();
  const founder = await createFounderSession(bindings, 'qa-disabled-founder@example.invalid');
  const response = await workerFetch(req('/api/v1/admin/qa/synthetic-learners', 'POST', {
    confirmation: 'PROVISION ONE SYNTHETIC WRITING QA LEARNER', request_id: '4a55a0ef-a083-4d93-9cad-ec6d985b790e'
  }, { Cookie: founder.cookie, 'X-CSRF-Token': founder.csrf, 'CF-Connecting-IP': '192.0.2.12' }), bindings);
  assert.equal(response.status, 404);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM admin_users').get().n, 1); // only the Founder exists
  bindings.DB.sqlite.close();
});

test('QA logout revokes only the QA session, clears its cookie, and retains the synthetic user and normal session', async () => {
  const bindings = env(); bindings.DB.migrate(); bindings.QA_SYNTHETIC_PROVISIONING_ENABLED = 'true';
  const founder = await createFounderSession(bindings, 'qa-logout-founder@example.invalid');
  const provision = await workerFetch(req('/api/v1/admin/qa/synthetic-learners', 'POST', {
    confirmation: 'PROVISION ONE SYNTHETIC WRITING QA LEARNER'
  }, { Cookie: founder.cookie, 'X-Admin-CSRF': founder.csrf, 'X-CSRF-Token': founder.csrf, 'CF-Connecting-IP': '192.0.2.41' }), bindings);
  assert.equal(provision.status, 201);
  const synthetic = await provision.json();
  const qaToken = provision.headers.get('set-cookie').split(';')[0].slice('soyint_qa_session='.length);
  const at = Math.floor(Date.now() / 1000);
  bindings.DB.sqlite.prepare(`INSERT INTO users(id,email,password_hash,password_salt,display_name,created_at,updated_at)
    VALUES('logout-unrelated','logout-unrelated@example.invalid','hash','salt','Unrelated fixture',?,?)`).run(at, at);
  const normalToken = 'unrelated-normal-session-token';
  bindings.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)')
    .run(await adminDigest(normalToken), 'logout-unrelated', 'unrelated-csrf', at + 3600, at, at);

  const before = await workerFetch(req('/api/v1/me', 'GET', null, {
    Cookie: `soyint_qa_session=${qaToken}; soyint_session=${normalToken}`
  }), bindings);
  assert.equal(before.status, 200);
  const profile = await before.json();
  assert.equal(profile.user.id, synthetic.account_id);

  const logout = await workerFetch(req('/api/v1/auth/logout', 'POST', {}, {
    Cookie: `soyint_qa_session=${qaToken}; soyint_session=${normalToken}`,
    'X-CSRF-Token': profile.csrf_token
  }), bindings);
  assert.equal(logout.status, 200);
  assert.equal(logout.headers.get('set-cookie'), 'soyint_qa_session=; Max-Age=0; Domain=soyint.org; Path=/; HttpOnly; Secure; SameSite=Lax');
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM users WHERE id=? AND synthetic_qa=1 AND active=1').get(synthetic.account_id).n, 1);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions WHERE token_hash=?').get(await adminDigest(qaToken)).n, 0);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions WHERE token_hash=?').get(await adminDigest(normalToken)).n, 1);
  assert.equal(bindings.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE user_id=? AND event='logout'").get(synthetic.account_id).n, 1);
  const qaAfter = await workerFetch(req('/api/v1/me', 'GET', null, { Cookie: `soyint_qa_session=${qaToken}` }), bindings);
  assert.equal(qaAfter.status, 401);
  const normalAfter = await workerFetch(req('/api/v1/me', 'GET', null, { Cookie: `soyint_session=${normalToken}` }), bindings);
  assert.equal(normalAfter.status, 200);
  assert.equal((await normalAfter.json()).user.id, 'logout-unrelated');
  bindings.DB.sqlite.close();
});
