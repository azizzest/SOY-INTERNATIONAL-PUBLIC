import { derivePassword, digest, normalizeEmail, requireCsrf, secureCookie } from './index.js';
import { createEmailProvider } from './email.js';

const TOKEN_TTL = 60 * 60;
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', ...headers } });
const now = () => Math.floor(Date.now() / 1000);
const validEmail = email => email.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const tokenValue = bytes => {
  let raw = '';
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};
async function boundedBody(request, limit = 4096) {
  if (Number(request.headers.get('Content-Length') || 0) > limit) return null;
  if (!request.body) return null;
  const reader = request.body.getReader(); let size = 0; let raw = '';
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    size += value.byteLength; if (size > limit) { await reader.cancel(); return null; }
    raw += new TextDecoder().decode(value, { stream: true });
  }
  try { return JSON.parse(raw + new TextDecoder().decode()); } catch { return null; }
}
async function rate(request, env, label, userId, limit, window) {
  const secret = String(env.RATE_LIMIT_SECRET || '').trim();
  const ip = request.headers.get('CF-Connecting-IP');
  if (!secret || !ip || /^(configure-me|REPLACE_)/i.test(secret)) return false;
  const at = now();
  const ipKey = `${label}-ip:${await digest(`${secret}:${ip}`)}`;
  const userKey = `${label}-account:${await digest(`${secret}:${userId}`)}`;
  const statement = (key, seconds) => env.DB.prepare(`INSERT INTO rate_limits(key,window_start,hit_count) VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END,hit_count=CASE WHEN window_start<=? THEN 1 ELSE hit_count+1 END RETURNING hit_count`).bind(key, at, at-seconds, at-seconds);
  const [ipResult, userResult] = await env.DB.batch([statement(ipKey, 900), statement(userKey, 3600)]);
  return Number(ipResult.results?.[0]?.hit_count) <= limit && Number(userResult.results?.[0]?.hit_count) <= limit;
}
async function send(env, to, kind, data = {}) {
  try { return (await createEmailProvider(env).send({ to, kind, ...data })).ok === true; }
  catch { return false; }
}

// Request contract: POST /api/v1/me/email-change {current_password,new_email}.
// Always returns the same status/body for duplicate addresses and delivery outcomes.
export async function requestEmailChange(request, env, current) {
  if (!requireCsrf(request, current.row)) return json({ error: 'csrf_failed' }, 403);
  if (!await rate(request, env, 'email-change-request', current.row.id, 5, 900)) return json({ error: 'rate_limited' }, 429, { 'retry-after': '900' });
  const data = await boundedBody(request);
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.current_password !== 'string' || data.current_password.length < 1 || data.current_password.length > 1024 || typeof data.new_email !== 'string') return json({ error: 'invalid_request' }, 422);
  const email = normalizeEmail(data.new_email);
  if (!validEmail(email)) return json({ error: 'invalid_email' }, 422);
  const user = await env.DB.prepare('SELECT password_hash,password_salt,display_name,email FROM users WHERE id=? AND active=1 AND verified_at IS NOT NULL').bind(current.row.id).first();
  const candidate = user ? await derivePassword(data.current_password, user.password_salt, Number(env.PASSWORD_ITERATIONS || 210000)) : '';
  if (!user || candidate !== user.password_hash) return json({ error: 'reauthentication_failed' }, 403);
  if (email === normalizeEmail(user.email)) return json({ error: 'email_unchanged' }, 422);
  const duplicate = await env.DB.prepare('SELECT 1 AS found FROM users WHERE email=? AND id<>? AND active=1').bind(email, current.row.id).first();
  if (duplicate) {
    await send(env, user.email, 'security_notification', { displayName: user.display_name, event: 'email change request' });
    return json({ ok: true }, 202);
  }
  const raw = tokenValue(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await digest(raw); const at = now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM email_change_tokens WHERE user_id=? AND used_at IS NULL').bind(current.row.id),
    env.DB.prepare('INSERT INTO email_change_tokens(token_hash,user_id,new_email,expires_at,created_at) VALUES(?,?,?,?,?)').bind(tokenHash,current.row.id,email,at+TOKEN_TTL,at)
  ]);
  const origin = String(env.WEB_ORIGIN || new URL(request.url).origin).replace(/\/$/, '');
  const delivered = await send(env, email, 'email_change', { displayName: user.display_name, actionUrl: `${origin}/#/email-change?token=${encodeURIComponent(raw)}` });
  await send(env, user.email, 'security_notification', { displayName: user.display_name, event: 'email change request' });
  if (!delivered) await env.DB.prepare('DELETE FROM email_change_tokens WHERE token_hash=? AND used_at IS NULL').bind(tokenHash).run();
  return json({ ok: true }, 202);
}

// Confirmation is a bearer-token operation; the 256-bit token is single-use and
// stored only as a SHA-256 digest. Success revokes every existing session.
export async function confirmEmailChange(request, env) {
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip || !await rate(request, env, 'email-change-confirm', ip, 10, 900)) return json({ error: 'rate_limited' }, 429, { 'retry-after': '900' });
  const data = await boundedBody(request);
  if (!data || typeof data.token !== 'string' || data.token.length !== 43) return json({ error: 'invalid_or_expired_token' }, 400);
  const tokenHash = await digest(data.token); const at = now();
  const claim = tokenValue(crypto.getRandomValues(new Uint8Array(16)));
  const pending = await env.DB.prepare('SELECT t.user_id,t.new_email,u.email,u.display_name FROM email_change_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=? AND t.used_at IS NULL AND t.expires_at>? AND u.active=1').bind(tokenHash,at).first();
  if (!pending || await env.DB.prepare('SELECT 1 AS found FROM users WHERE email=? AND id<>? AND active=1').bind(pending.new_email,pending.user_id).first()) return json({ error: 'invalid_or_expired_token' }, 400);
  const consume = env.DB.prepare('UPDATE email_change_tokens SET used_at=?,claim_id=? WHERE token_hash=? AND used_at IS NULL AND expires_at>?').bind(at,claim,tokenHash,at);
  const update = env.DB.prepare('UPDATE users SET email=?,updated_at=? WHERE id=? AND active=1 AND email<>? AND EXISTS(SELECT 1 FROM email_change_tokens WHERE token_hash=? AND claim_id=?) AND NOT EXISTS(SELECT 1 FROM users WHERE email=? AND id<>?)').bind(pending.new_email,at,pending.user_id,pending.new_email,tokenHash,claim,pending.new_email,pending.user_id);
  const revokeSessions = env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM email_change_tokens WHERE token_hash=? AND claim_id=?) AND EXISTS(SELECT 1 FROM users WHERE id=? AND email=? AND updated_at=?)').bind(pending.user_id,tokenHash,claim,pending.user_id,pending.new_email,at);
  const removeOtherPending = env.DB.prepare('DELETE FROM email_change_tokens WHERE user_id=? AND token_hash<>? AND EXISTS(SELECT 1 FROM email_change_tokens WHERE token_hash=? AND claim_id=?)').bind(pending.user_id,tokenHash,tokenHash,claim);
  const audit = env.DB.prepare("INSERT INTO audit_events(user_id,event,created_at,metadata_json) SELECT ?,?,?, '{}' WHERE EXISTS(SELECT 1 FROM email_change_tokens WHERE token_hash=? AND claim_id=?) AND EXISTS(SELECT 1 FROM users WHERE id=? AND email=? AND updated_at=?)").bind(pending.user_id,'email_changed',at,tokenHash,claim,pending.user_id,pending.new_email,at);
  try {
    const result = await env.DB.batch([consume,update,revokeSessions,removeOtherPending,audit]);
    if (Number(result[0]?.meta?.changes) !== 1 || Number(result[1]?.meta?.changes) !== 1) return json({ error: 'invalid_or_expired_token' }, 400);
  } catch { return json({ error: 'invalid_or_expired_token' }, 400); }
  const updated = await env.DB.prepare('SELECT email FROM users WHERE id=?').bind(pending.user_id).first();
  if (normalizeEmail(updated?.email) !== normalizeEmail(pending.new_email)) return json({ error: 'invalid_or_expired_token' }, 400);
  await Promise.all([
    send(env,pending.email,'security_notification',{displayName:pending.display_name,event:'account email changed'}),
    send(env,pending.new_email,'security_notification',{displayName:pending.display_name,event:'account email changed'})
  ]);
  return json({ ok: true }, 200, { 'set-cookie': secureCookie('', 0) });
}
