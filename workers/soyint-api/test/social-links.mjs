import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fetch as workerFetch } from '../src/index.js';
import { adminDigest } from '../src/admin.js';

class Statement {
  constructor(db, sql, values = []) { this.db = db; this.sql = sql; this.values = values; }
  bind(...values) { this.values = values; return this; }
  first() { return this.db.sqlite.prepare(this.sql).get(...this.values) || null; }
  all() { return { results: this.db.sqlite.prepare(this.sql).all(...this.values) }; }
  run() { const result = this.db.sqlite.prepare(this.sql).run(...this.values); return { meta: { changes: Number(result.changes) } }; }
}
class DB {
  constructor() { this.sqlite = new DatabaseSync(':memory:'); }
  prepare(sql) { return new Statement(this, sql); }
  batch(statements) { return statements.map(statement => statement.run()); }
}
const origin = 'https://soyint.test';
function req(path, method = 'GET', body, headers = {}) {
  return new Request(`${origin}${path}`, { method, headers: { Origin: origin, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
test('public reads expose configured official links only; writes require Admin and CSRF', async () => {
  const database = new DB();
  for (const file of ['0001_initial.sql', '0002_admin_auth.sql', '0035_social_links.sql']) database.sqlite.exec(readFileSync(resolve('migrations', file), 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  database.sqlite.prepare("INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,mfa_enabled,active,created_at,updated_at) VALUES('admin-1','admin@example.invalid','x','x','Admin','x',1,1,?,?)").run(now, now);
  const adminToken = 'opaque-admin-social-test-token'; const csrf = 'social-csrf-token';
  database.sqlite.prepare('INSERT INTO admin_sessions(session_hash,admin_id,csrf_token,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await adminDigest(adminToken), 'admin-1', csrf, now, now + 600, now);
  database.sqlite.prepare("INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,mfa_enabled,active,created_at,updated_at) VALUES('editor-1','editor@example.invalid','x','x','Editor','x',1,1,?,?)").run(now, now);
  const editorToken = 'opaque-editor-social-test-token';
  database.sqlite.prepare('INSERT INTO admin_sessions(session_hash,admin_id,csrf_token,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await adminDigest(editorToken), 'editor-1', 'editor-csrf', now, now + 600, now);
  const env = { DB: database, RATE_LIMIT_SECRET: 'r'.repeat(64), WEB_ORIGIN: origin };
  const publicBefore = await workerFetch(req('/api/v1/social-links'), env);
  assert.equal(publicBefore.status, 200);
  assert.deepEqual((await publicBefore.json()).links, { instagram: 'https://www.instagram.com/soyint.global/', telegram: 'https://t.me/SOYINT_TG', tiktok: 'https://www.tiktok.com/@soy.int', support_bot: 'https://t.me/soyint_support_bot' });
  assert.equal(publicBefore.headers.get('cache-control'), 'no-store');
  const unauthorized = await workerFetch(req('/api/v1/admin/social-links', 'PUT', { links: { instagram: 'https://instagram.com/attacker' } }), env);
  assert.equal(unauthorized.status, 401);
  const editorDenied = await workerFetch(req('/api/v1/admin/social-links', 'PUT', { links: {} }, { Cookie: `soyint_admin=${editorToken}`, 'X-CSRF-Token': 'editor-csrf' }), env);
  assert.equal(editorDenied.status, 403);
  const cookie = { Cookie: `soyint_admin=${adminToken}` };
  const noCsrf = await workerFetch(req('/api/v1/admin/social-links', 'PUT', { links: {} }, cookie), env);
  assert.equal(noCsrf.status, 403);
  const badHost = await workerFetch(req('/api/v1/admin/social-links', 'PUT', { links: { instagram: 'https://attacker.invalid/x' } }, { ...cookie, 'X-CSRF-Token': csrf }), env);
  assert.equal(badHost.status, 422);
  const saved = await workerFetch(req('/api/v1/admin/social-links', 'PUT', { links: { instagram: '', telegram: 'https://t.me/SOYINT_TG', tiktok: '', support_bot: 'https://t.me/soyint_support_bot' } }, { ...cookie, 'X-CSRF-Token': csrf }), env);
  assert.equal(saved.status, 200);
  const publicAfter = await workerFetch(req('/api/v1/social-links'), env);
  assert.deepEqual((await publicAfter.json()).links, { telegram: 'https://t.me/SOYINT_TG', support_bot: 'https://t.me/soyint_support_bot' });
});
