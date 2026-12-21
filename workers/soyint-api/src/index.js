import { refreshPublicCatalogue, servePublicCatalogue } from './public-catalogue-snapshot.js';
const PASSWORD_ITERATIONS = 210000;
const SESSION_TTL = 8 * 60 * 60;
const REMEMBER_IDLE_TTL = 30 * 24 * 60 * 60;
const REMEMBER_MAX_TTL = 30 * 24 * 60 * 60;
const RENEW_WINDOW = REMEMBER_IDLE_TTL / 2;
const TOKEN_TTL = 60 * 60;
const MAX_PROGRESS_RECORDS = 200;
const MAX_PAYLOAD_BYTES = 100000;
const MAX_PROGRESS_BODY_BYTES = 64 * 1024 * 1024;
const encoder = new TextEncoder();
import { createEmailProvider, emailProviderConfigured } from './email.js';
import { handleAdminApi } from './admin.js';
import { handlePublicUniversities, handleUniversityEligibility, handleUniversityEligibilityOrder, handleUniversityProgramPhoto } from './universities.js';
import { validateAcademicProfile } from './academic-profile.js';
import { PLACEMENT_BANK_VERSION, PLACEMENT_QUESTION_COUNT, createPlacementQuestions, gradePlacementQuestions, publicPlacementQuestions, recommendedLevel } from './placement.js';
import { handleLearnerCourseApi, handlePublicCertificate, issueFourComponentCertificate } from './courses.js';
import { handleSlmApi } from './slm.js';
import { handleAudioApi } from './audio.js';
import { handleFourComponentExamApi } from './four-component-exam.js';
import { WRITING_ASSETS } from './writing-assets.generated.js';
import { WRITING_REFERENCE } from './writing-reference.js';
import { learnerStreak, validTimezone } from './streak.js';
import { friendsRoute } from './friends.js';
import { telegramLinkRoute, telegramLinkClaim } from './telegram-link.js';
import { confirmEmailChange, requestEmailChange } from './email-change.js';

function now() { return Math.floor(Date.now() / 1000); }

function base64url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(normalized), char => char.charCodeAt(0));
}

export function normalizeEmail(value) { return String(value || '').trim().toLowerCase(); }

export function validateRegistration({ email, password, displayName = '', ageConfirmed, termsAccepted, privacyAcknowledged, termsVersion, privacyVersion }, expectedTerms, expectedPrivacy) {
  const errors = [];
  const normalized = normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 320) errors.push('invalid_email');
  if (String(password || '').length < 12) errors.push('password_too_short');
  if (String(displayName).length > 120) errors.push('display_name_too_long');
  if (ageConfirmed !== true) errors.push('age_confirmation_required');
  if (termsAccepted !== true) errors.push('terms_required');
  if (privacyAcknowledged !== true) errors.push('privacy_acknowledgement_required');
  if (!termsVersion || termsVersion !== expectedTerms) errors.push('terms_version_required');
  if (!privacyVersion || privacyVersion !== expectedPrivacy) errors.push('privacy_version_required');
  return errors;
}

export async function digest(value) {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(String(value)))));
}

export async function derivePassword(password, salt, iterations = PASSWORD_ITERATIONS) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), { name: 'PBKDF2' }, false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: fromBase64url(salt), iterations, hash: 'SHA-256' }, key, 256);
  return base64url(new Uint8Array(bits));
}

export function secureCookie(token, maxAge = REMEMBER_MAX_TTL) {
  const lifetime = maxAge === null ? '' : `; Max-Age=${maxAge}`;
  return `soyint_session=${token}${lifetime}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

const QA_SESSION_COOKIE_CLEAR = 'soyint_qa_session=; Max-Age=0; Domain=soyint.org; Path=/; HttpOnly; Secure; SameSite=Lax';

export function parseCookies(header = '') {
  const result = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0) result[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  }
  return result;
}

export function mergeProgress(current, incoming) {
  if (!current) return { status: 'accepted', revision: 1 };
  if (incoming.expected_revision !== undefined && Number(incoming.expected_revision) !== Number(current.revision)) return { status: 'conflict', reason: 'revision_mismatch', current };
  if (Number(incoming.updated_at || 0) <= Number(current.updated_at || 0)) return { status: 'conflict', reason: 'server_newer', current };
  return { status: 'accepted', revision: Number(current.revision) + 1 };
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', ...headers } });
}

function publicOrigin(request, env) { return env.WEB_ORIGIN || new URL(request.url).origin; }
function allowedOrigins(request, env) {
  const allowed = [publicOrigin(request, env)];
  // The separate admin host is accepted only for admin API paths. It cannot
  // initiate learner authentication, profile, progress, or curriculum calls.
  if (new URL(request.url).pathname.startsWith('/api/v1/admin/') && env.ADMIN_ORIGIN) allowed.push(env.ADMIN_ORIGIN);
  return allowed;
}
export function sameOrigin(request, env) {
  const origin = request.headers.get('Origin');
  if (origin) return allowedOrigins(request, env).includes(origin);
  // Same-origin browser fetches normally include Origin. For legitimate
  // requests where browsers omit it, require Fetch Metadata evidence instead
  // of treating an absent header as same-origin.
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())) return true;
  return request.headers.get('Sec-Fetch-Site') === 'same-origin';
}
function cors(request, env) {
  const origin = request.headers.get('Origin');
  return origin && allowedOrigins(request, env).includes(origin) ? { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'Content-Type, X-CSRF-Token', 'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS', vary: 'Origin' } : {};
}
const BODY_TOO_LARGE = Symbol('body-too-large');
async function body(request, maxBytes = 1_048_576) {
  const parsed = await boundedJson(request, maxBytes);
  return parsed.tooLarge ? BODY_TOO_LARGE : parsed.value;
}
async function boundedJson(request, maxBytes) {
  const declaredLength = request.headers.get('Content-Length');
  if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > maxBytes)) return { tooLarge: true };
  if (!request.body) return { value: null };
  const reader=request.body.getReader();const decoder=new TextDecoder();let bytes=0;let text='';
  try {
    while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>maxBytes){await reader.cancel();return {tooLarge:true};}text+=decoder.decode(value,{stream:true});}
    text+=decoder.decode();
    try{return {value:JSON.parse(text)};}catch{return {value:null};}
  } catch { try { await reader.cancel(); } catch {} return { value:null }; }
}

async function rateKey(request, env, label) {
  const ip = String(request.headers.get('CF-Connecting-IP') || '').trim();
  const secret = String(env.RATE_LIMIT_SECRET || '').trim();
  if (!ip || !secret || /^(configure-me|REPLACE_)/i.test(secret)) return null;
  return `${label}:${await digest(`${secret}:${ip}`)}`;
}
async function rateLimitDecision(request, env, label, limit, windowSeconds) {
  try {
    const key = await rateKey(request, env, label);
    if (!key) return null;
    return await consumeRateLimit(env.DB, key, limit, windowSeconds);
  } catch { return null; }
}

async function accountRateLimitDecision(env, label, email, limit, windowSeconds) {
  try {
    const secret = String(env.RATE_LIMIT_SECRET || '').trim();
    if (!secret || /^(configure-me|REPLACE_)/i.test(secret)) return null;
    const identity = normalizeEmail(email);
    if (!identity || identity.length > 320) return false;
    const key = `${label}:${await digest(`${secret}:account:${identity}`)}`;
    return await consumeRateLimit(env.DB, key, limit, windowSeconds);
  } catch { return null; }
}

const RATE_LIMIT_RETENTION_SECONDS = 24 * 60 * 60;
const RATE_LIMIT_CLEANUP_BATCH_SIZE = 100;
const RATE_LIMIT_CLEANUP_INTERVAL_SECONDS = 60 * 60;
const RECORD_CLEANUP_BATCH_SIZE = 100;
const EXPIRED_RECORD_RETENTION_SECONDS = 24 * 60 * 60;
const ABANDONED_SESSION_RETENTION_SECONDS = 30 * 24 * 60 * 60;
const SLM_ASSESSMENT_CLEARED_RESULT_JSON = '{"questions":{"hanzi_translation":[],"pinyin_hanzi":[],"independent_writing":[]},"answers":{"hanzi_translation":{},"pinyin_hanzi":{},"independent_writing":{}}}';
let lastRateLimitCleanupAt = 0;
let rateLimitCleanupInFlight = null;

export async function cleanupStaleRateLimits(db, at = now()) {
  const cutoff = at - RATE_LIMIT_RETENTION_SECONDS;
  const result = await db.prepare(`DELETE FROM rate_limits
    WHERE key IN (
      SELECT key FROM rate_limits
      WHERE window_start < ?
      ORDER BY window_start ASC
      LIMIT ?
    )`).bind(cutoff, RATE_LIMIT_CLEANUP_BATCH_SIZE).run();
  return Number(result?.meta?.changes ?? result?.changes ?? 0);
}

// Keep audit/history rows; only remove expired authentication material and
// close/scrub abandoned, still-in-progress attempt snapshots in bounded batches.
export async function cleanupExpiredAuthAndAttempts(db, at = now()) {
  const cutoff = at - EXPIRED_RECORD_RETENTION_SECONDS;
  const attemptsCutoff = at - EXPIRED_RECORD_RETENTION_SECONDS;
  const existing = await db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  const tables = new Set((existing.results || []).map(row => row.name));
  const definitions = [
    ['sessions', `DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM sessions WHERE expires_at<? ORDER BY expires_at LIMIT ?)`, [cutoff, RECORD_CLEANUP_BATCH_SIZE]],
    ['action_tokens', `DELETE FROM action_tokens WHERE token_hash IN (SELECT token_hash FROM action_tokens WHERE (used_at IS NOT NULL AND used_at<?) OR (used_at IS NULL AND expires_at<?) ORDER BY expires_at LIMIT ?)`, [cutoff, cutoff, RECORD_CLEANUP_BATCH_SIZE]],
    ['placement_attempts', `UPDATE placement_attempts SET status='expired',questions_json='[]' WHERE id IN (SELECT id FROM placement_attempts WHERE status='in_progress' AND expires_at<? ORDER BY expires_at LIMIT ?)`, [attemptsCutoff, RECORD_CLEANUP_BATCH_SIZE]],
    ['review_attempts', `UPDATE review_attempts SET status='expired',questions_json='[]' WHERE id IN (SELECT id FROM review_attempts WHERE status='in_progress' AND expires_at<? ORDER BY expires_at LIMIT ?)`, [attemptsCutoff, RECORD_CLEANUP_BATCH_SIZE]],
    ['course_lesson_attempts', `UPDATE course_lesson_attempts SET status='expired',questions_json='[]' WHERE id IN (SELECT id FROM course_lesson_attempts WHERE status='in_progress' AND expires_at<? ORDER BY expires_at LIMIT ?)`, [attemptsCutoff, RECORD_CLEANUP_BATCH_SIZE]],
    ['course_vocabulary_attempts', `UPDATE course_vocabulary_attempts SET status='expired',questions_json='[]' WHERE id IN (SELECT id FROM course_vocabulary_attempts WHERE status='in_progress' AND expires_at<? ORDER BY expires_at LIMIT ?)`, [attemptsCutoff, RECORD_CLEANUP_BATCH_SIZE]],
    ['course_writing_attempts', `UPDATE course_writing_attempts SET status='expired' WHERE id IN (SELECT id FROM course_writing_attempts WHERE status='in_progress' AND expires_at<? ORDER BY expires_at LIMIT ?)`, [attemptsCutoff, RECORD_CLEANUP_BATCH_SIZE]],
    ['final_exam_attempts', `UPDATE final_exam_attempts SET status='expired',questions_json='[]' WHERE id IN (SELECT id FROM final_exam_attempts WHERE status='in_progress' AND expires_at<? ORDER BY expires_at LIMIT ?)`, [attemptsCutoff, RECORD_CLEANUP_BATCH_SIZE]],
    ['slm_final_exams', `UPDATE slm_final_exams SET status='expired',selected_words_json='[]',result_json='{}' WHERE id IN (SELECT id FROM slm_final_exams WHERE status IN ('in_progress','expired') AND created_at<? AND (status='in_progress' OR selected_words_json<>'[]' OR COALESCE(result_json,'')<>'{}') ORDER BY created_at LIMIT ?)`, [attemptsCutoff, RECORD_CLEANUP_BATCH_SIZE]],
    ['slm_assessment_attempts', `UPDATE slm_assessment_attempts SET status='expired',result_json='${SLM_ASSESSMENT_CLEARED_RESULT_JSON}' WHERE id IN (SELECT id FROM slm_assessment_attempts WHERE status IN ('in_progress','expired') AND created_at<? AND (status='in_progress' OR COALESCE(result_json,'') NOT IN ('{}','${SLM_ASSESSMENT_CLEARED_RESULT_JSON}')) ORDER BY created_at LIMIT ?)`, [attemptsCutoff, RECORD_CLEANUP_BATCH_SIZE]],
    ['slm_writing_attempts', `UPDATE slm_writing_attempts SET input_json='{}' WHERE id IN (
      SELECT a.id FROM slm_writing_attempts a JOIN slm_learning_sessions s ON s.id=a.session_id
      WHERE s.status IN ('in_progress','abandoned') AND s.updated_at<? AND a.input_json<>'{}'
      ORDER BY s.updated_at,a.created_at,a.id LIMIT ?)`, [at - ABANDONED_SESSION_RETENTION_SECONDS, RECORD_CLEANUP_BATCH_SIZE]],
    ['slm_learning_sessions', `UPDATE slm_learning_sessions SET status='abandoned',answers_json='[]' WHERE id IN (SELECT id FROM slm_learning_sessions WHERE status IN ('in_progress','abandoned') AND updated_at<? AND (status='in_progress' OR answers_json<>'[]') ORDER BY updated_at LIMIT ?)`, [at - ABANDONED_SESSION_RETENTION_SECONDS, RECORD_CLEANUP_BATCH_SIZE]],
  ];
  const statements = definitions.filter(([table]) => tables.has(table)).map(([, sql, params]) => db.prepare(sql).bind(...params));
  if (!statements.length) return 0;
  const results = await db.batch(statements);
  return results.reduce((sum, result) => sum + Number(result?.meta?.changes ?? result?.changes ?? 0), 0);
}

async function maintainRateLimitRetention(db, at = now()) {
  if (typeof db?.batch !== 'function') return;
  if (at - lastRateLimitCleanupAt < RATE_LIMIT_CLEANUP_INTERVAL_SECONDS) return;
  if (rateLimitCleanupInFlight) return rateLimitCleanupInFlight;
  rateLimitCleanupInFlight = cleanupStaleRateLimits(db, at).then(() => {
    return cleanupExpiredAuthAndAttempts(db, at);
  }).then(() => {
    lastRateLimitCleanupAt = at;
  }).finally(() => { rateLimitCleanupInFlight = null; });
  return rateLimitCleanupInFlight;
}

function rateLimitStatement(db, key, windowSeconds, at) {
  return db.prepare(`INSERT INTO rate_limits(key,window_start,hit_count) VALUES(?,?,1)
    ON CONFLICT(key) DO UPDATE SET
      window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END,
      hit_count=CASE WHEN window_start<=? THEN 1 ELSE hit_count+1 END
    RETURNING hit_count, window_start`).bind(key, at, at-windowSeconds, at-windowSeconds);
}
export async function consumeRateLimit(db, key, limit, windowSeconds, at = now()) {
  const row = await rateLimitStatement(db, key, windowSeconds, at).first();
  return Number(row?.hit_count) <= limit;
}
export async function consumeRateLimitWindow(db, key, limit, windowSeconds, at = now()) {
  const row = await rateLimitStatement(db, key, windowSeconds, at).first();
  const windowStart = Number(row?.window_start);
  return {
    allowed: Number(row?.hit_count) <= limit,
    retryAfterSeconds: Math.max(1, windowStart + windowSeconds - at),
    windowStart,
  };
}

async function createToken(db, userId, kind, at = now()) {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
  await db.prepare('INSERT INTO action_tokens(token_hash,user_id,kind,expires_at,created_at) VALUES(?,?,?,?,?)').bind(await digest(token), userId, kind, at + TOKEN_TTL, at).run();
  return token;
}

async function deliverToken(env, token, kind, email) {
  if (!env.API_ORIGIN || env.API_ORIGIN.includes('REPLACE_WITH')) return false;
  const webOrigin = env.PUBLIC_ORIGIN || env.WEB_ORIGIN;
  if (!webOrigin || webOrigin.includes('REPLACE_WITH')) return false;
  const section = kind === 'verify_email' ? 'verify' : 'reset-password';
  const actionUrl = `${webOrigin}/#/${section}?token=${encodeURIComponent(token)}`;
  try {
    const result = await createEmailProvider(env).send({ to: email, kind, actionUrl });
    return result.ok === true;
  } catch (error) {
    console.error('soyint-email-delivery-failed');
    return false;
  }
}

async function session(request, env) {
  const cookies = parseCookies(request.headers.get('Cookie') || '');
  const qaToken = env.QA_SYNTHETIC_PROVISIONING_ENABLED === 'true' ? cookies.soyint_qa_session : '';
  if (qaToken) {
    const qaRow = await env.DB.prepare(`SELECT u.id,u.email,u.display_name,u.language,u.hsk_level,u.verified_at,s.csrf_token,s.expires_at,s.created_at
      FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.expires_at>? AND u.active=1 AND u.synthetic_qa=1`)
      .bind(await digest(qaToken), now()).first();
    if (qaRow) return { token: qaToken, row: qaRow, qaSession: true };
  }
  const token = cookies.soyint_session;
  if (!token) return null;
  const row = await env.DB.prepare('SELECT u.id,u.email,u.display_name,u.language,u.hsk_level,u.verified_at,s.csrf_token,s.expires_at,s.created_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1').bind(await digest(token), now()).first();
  return row ? { token, row, qaSession: false } : null;
}
export function requireCsrf(request, sessionRow) { return sessionRow && request.headers.get('X-CSRF-Token') === sessionRow.csrf_token; }
async function audit(db, userId, event, metadata = {}) { await db.prepare('INSERT INTO audit_events(user_id,event,created_at,metadata_json) VALUES(?,?,?,?)').bind(userId || null, event, now(), JSON.stringify(metadata)).run(); }

async function handleRegister(request, env) {
  if (env.REGISTRATION_ENABLED !== 'true' || env.LEGAL_APPROVED !== 'true' || !emailProviderConfigured(env)) return json({ error: 'registration_disabled' }, 503);
  const rateAllowed = await rateLimitDecision(request, env, 'register', 5, 900);
  if (rateAllowed === null) return json({ error: 'rate_limit_unavailable' }, 503);
  if (!rateAllowed) return json({ error: 'rate_limited' }, 429);
  const data = await body(request, 8192); if (data === BODY_TOO_LARGE) return json({ error: 'payload_too_large' }, 413); if (!data) return json({ error: 'invalid_json' }, 400);
  const errors = validateRegistration(data, env.TERMS_VERSION, env.PRIVACY_VERSION); if (errors.length) return json({ error: 'invalid_registration', fields: errors }, 422);
  const at = now(); const id = crypto.randomUUID(); const salt = base64url(crypto.getRandomValues(new Uint8Array(16))); const passwordHash = await derivePassword(data.password, salt, Number(env.PASSWORD_ITERATIONS || PASSWORD_ITERATIONS));
  const email=normalizeEmail(data.email), ageVersion=String(env.AGE_CONFIRMATION_VERSION || 'age-18-v1');
  const token=base64url(crypto.getRandomValues(new Uint8Array(32))), tokenHash=await digest(token);
  const statements=[
    env.DB.prepare('INSERT INTO users(id,email,password_hash,password_salt,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').bind(id,email,passwordHash,salt,String(data.displayName || 'SOY INTERNATIONAL Student').slice(0,120),at,at),
    env.DB.prepare("INSERT INTO learner_onboarding(user_id,status,created_at,updated_at) VALUES(?,'pending',?,?)").bind(id,at,at),
    env.DB.prepare('INSERT INTO consents(user_id,document,version,accepted_at) VALUES(?,?,?,?),(?,?,?,?),(?,?,?,?)').bind(id,'terms',env.TERMS_VERSION,at,id,'privacy',env.PRIVACY_VERSION,at,id,'age_confirmation',ageVersion,at),
    env.DB.prepare('INSERT INTO action_tokens(token_hash,user_id,kind,expires_at,created_at) VALUES(?,?,?,?,?)').bind(tokenHash,id,'verify_email',at+TOKEN_TTL,at)
  ];
  try {
    await env.DB.batch(statements);
  } catch (error) {
    // Only an existing email receives the enumeration-safe duplicate response.
    const existing=await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
    if(existing)return json({ok:true,verification_required:true},201);
    throw error;
  }
  if(!await deliverToken(env,token,'verify_email',email)){
    await env.DB.batch([
      env.DB.prepare('DELETE FROM action_tokens WHERE user_id=?').bind(id),
      env.DB.prepare('DELETE FROM consents WHERE user_id=?').bind(id),
      env.DB.prepare('DELETE FROM learner_onboarding WHERE user_id=?').bind(id),
      env.DB.prepare('DELETE FROM users WHERE id=?').bind(id)
    ]);
    return json({error:'email_delivery_unavailable'},503);
  }
  await audit(env.DB,id,'account_registered');
  return json({ok:true,verification_required:true},201);
}

async function handleVerify(request, env) {
  // Verification links are bearer capabilities, but token guessing must not
  // trigger unbounded hashing or D1 reads. Fail closed if the shared limiter
  // cannot derive a key or persist its counter.
  const clientIp = String(request.headers.get('CF-Connecting-IP') || '').trim();
  if (!clientIp) return json({ error: 'rate_limit_unavailable' }, 503);
  let decision;
  try {
    const key = await rateKey(request, env, 'verify-email-token');
    if (!key) return json({ error: 'rate_limit_unavailable' }, 503);
    decision = await consumeRateLimitWindow(env.DB, key, 10, 900);
  }
  catch { return json({ error: 'rate_limit_unavailable' }, 503); }
  if (!decision.allowed) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(decision.retryAfterSeconds) });

  const url = new URL(request.url);
  const data = await body(request, 1024);
  if (url.search || !data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).length !== 1 || typeof data.token !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(data.token)) {
    return json({ error: 'invalid_or_expired_token' }, 400);
  }

  const tokenHash = await digest(data.token);
  const row = await env.DB.prepare("SELECT user_id FROM action_tokens WHERE token_hash=? AND kind='verify_email' AND used_at IS NULL AND expires_at>?").bind(tokenHash, now()).first();
  if (!row) return json({ error: 'invalid_or_expired_token' }, 400);
  const at = now();
  const results = await env.DB.batch([
    env.DB.prepare("UPDATE users SET verified_at=?,updated_at=? WHERE id=? AND EXISTS(SELECT 1 FROM action_tokens WHERE token_hash=? AND kind='verify_email' AND used_at IS NULL AND expires_at>?)").bind(at, at, row.user_id, tokenHash, at),
    env.DB.prepare("UPDATE action_tokens SET used_at=? WHERE token_hash=? AND kind='verify_email' AND used_at IS NULL AND expires_at>?").bind(at, tokenHash, at)
  ]);
  if (!Number(results[0]?.meta?.changes) || !Number(results[1]?.meta?.changes)) return json({ error: 'invalid_or_expired_token' }, 400);
  await audit(env.DB, row.user_id, 'email_verified');
  return json({ ok: true });
}

async function handleLogin(request, env) {
  const rateAllowed = await rateLimitDecision(request, env, 'login', 10, 300);
  if (rateAllowed === null) return json({ error: 'rate_limit_unavailable' }, 503);
  if (!rateAllowed) return json({ error: 'rate_limited' }, 429);
  const data = await body(request, 8192); if (data === BODY_TOO_LARGE) return json({ error: 'payload_too_large' }, 413); if (!data) return json({ error: 'invalid_json' }, 400);
  const row = await env.DB.prepare('SELECT * FROM users WHERE email=? AND active=1').bind(normalizeEmail(data.email)).first(); const candidate = await derivePassword(String(data.password || ''), row?.password_salt || 'AAAAAAAAAAAAAAAAAAAAAA', Number(env.PASSWORD_ITERATIONS || PASSWORD_ITERATIONS)); const valid = Boolean(row) && candidate === row.password_hash; if (!valid) return json({ error: 'invalid_credentials' }, 401);
  const remember = data.rememberMe !== false && Boolean(row.verified_at);
  const token = (remember ? 'r.' : '') + base64url(crypto.getRandomValues(new Uint8Array(32)));
  const csrf = base64url(crypto.getRandomValues(new Uint8Array(24)));
  const at = now();
  const ttl = remember ? REMEMBER_IDLE_TTL : SESSION_TTL;
  await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').bind(await digest(token), row.id, csrf, at + ttl, at, at).run();
  await audit(env.DB, row.id, 'login');
  // Verified sessions persist by default. Explicit opt-out remains browser-session only.
  const cookieAge = remember ? ttl : null;
  const onboarding=await env.DB.prepare('SELECT status FROM learner_onboarding WHERE user_id=?').bind(row.id).first();
  return json({ ok: true, verified: Boolean(row.verified_at), onboarding_required:Boolean(row.verified_at)&&onboarding?.status!=='completed', csrf_token: csrf, user_id: row.id }, 200, { 'set-cookie': secureCookie(token, cookieAge) });
}
async function handleResendVerification(request, env) {
  if (!emailProviderConfigured(env)) return json({ error: 'email_delivery_unavailable' }, 503);
  const allowed = await rateLimitDecision(request, env, 'verify-resend', 3, 900);
  if (allowed === null) return json({ error: 'rate_limit_unavailable' }, 503);
  if (!allowed) return json({ error: 'rate_limited' }, 429);
  const data = await body(request, 8192); if (data === BODY_TOO_LARGE) return json({ error: 'payload_too_large' }, 413); if (!data) return json({ error: 'invalid_json' }, 400);
  const email = normalizeEmail(data.email);
  const accountAllowed = await accountRateLimitDecision(env, 'verify-resend-account', email, 3, 900);
  if (accountAllowed === null) return json({ error: 'rate_limit_unavailable' }, 503);
  if (!accountAllowed) return json({ ok: true });
  const row = await env.DB.prepare('SELECT id,email,display_name,verified_at FROM users WHERE email=? AND active=1').bind(email).first();
  if (!row || row.verified_at) return json({ ok: true });
  const token = await createToken(env.DB, row.id, 'verify_email');
  if (!await deliverToken(env, token, 'verify_email', row.email)) return json({ error: 'email_delivery_unavailable' }, 503);
  return json({ ok: true });
}

function renewalExpiry(current, at) {
  if (!current.token.startsWith('r.') || !current.row.verified_at ||
      current.row.expires_at <= at || current.row.expires_at - at > RENEW_WINDOW) return null;
  const next = Math.min(at + REMEMBER_IDLE_TTL, current.row.created_at + REMEMBER_MAX_TTL);
  return next > current.row.expires_at ? next : null;
}

async function renewSession(request, env, current) {
  if (!requireCsrf(request, current.row)) return json({ error: 'csrf_failed' }, 403);
  const at = now();
  const expires = renewalExpiry(current, at);
  if (!expires) return json({ renewed: false });
  const result = await env.DB.prepare(`UPDATE sessions SET expires_at=?,last_seen_at=?
    WHERE token_hash=? AND expires_at=? AND expires_at>?
      AND EXISTS (SELECT 1 FROM users WHERE users.id=sessions.user_id AND active=1 AND verified_at IS NOT NULL)`)
    .bind(expires, at, await digest(current.token), current.row.expires_at, at).run();
  if (!result.meta.changes) return json({ renewed: false });
  return json({ renewed: true }, 200, { 'set-cookie': secureCookie(current.token, expires - at) });
}

async function handleResetRequest(request, env) {
  const rateAllowed = await rateLimitDecision(request, env, 'reset', 5, 900); if (rateAllowed === null) return json({ error: 'rate_limit_unavailable' }, 503); if (!rateAllowed) return json({ error: 'rate_limited' }, 429);
  const data = await body(request, 8192); if (data === BODY_TOO_LARGE) return json({ error: 'payload_too_large' }, 413); if (!data) return json({ error: 'invalid_json' }, 400);
  const email = normalizeEmail(data.email);
  const accountAllowed = await accountRateLimitDecision(env, 'reset-account', email, 3, 900);
  if (accountAllowed === null) return json({ error: 'rate_limit_unavailable' }, 503);
  if (!accountAllowed) return json({ ok: true });
  const row = await env.DB.prepare('SELECT id,email FROM users WHERE email=? AND active=1').bind(email).first(); if (row) { const token = await createToken(env.DB, row.id, 'reset_password'); if (!await deliverToken(env, token, 'reset_password', row.email)) await env.DB.prepare('DELETE FROM action_tokens WHERE token_hash=?').bind(await digest(token)).run(); } return json({ ok: true });
}

async function handleReset(request, env) {
  const allowed = await rateLimitDecision(request, env, 'reset-complete', 5, 900); if (allowed === null) return json({ error: 'rate_limit_unavailable' }, 503); if (!allowed) return json({ error: 'rate_limited' }, 429);
  const data = await body(request, 8192); if (data === BODY_TOO_LARGE) return json({ error: 'payload_too_large' }, 413); if (!data || String(data.password || '').length < 12 || String(data.password || '').length > 1024 || data.password !== data.confirmation) return json({ error: 'invalid_password' }, 422); if(typeof data.token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(data.token))return json({error:'invalid_or_expired_token'},400); const tokenHash = await digest(data.token);
  const row = await env.DB.prepare("SELECT user_id FROM action_tokens WHERE token_hash=? AND kind='reset_password' AND used_at IS NULL AND expires_at>?").bind(tokenHash, now()).first(); if (!row) return json({ error: 'invalid_or_expired_token' }, 400);
  const salt = base64url(crypto.getRandomValues(new Uint8Array(16))); const at = now();
  const candidate = await derivePassword(data.password, salt, Number(env.PASSWORD_ITERATIONS || PASSWORD_ITERATIONS));
  const results = await env.DB.batch([
    env.DB.prepare("UPDATE users SET password_hash=?,password_salt=?,updated_at=? WHERE id=? AND EXISTS(SELECT 1 FROM action_tokens WHERE token_hash=? AND kind='reset_password' AND used_at IS NULL AND expires_at>?)").bind(candidate, salt, at, row.user_id, tokenHash, now()),
    env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM action_tokens WHERE token_hash=? AND used_at IS NULL)').bind(row.user_id, tokenHash),
    env.DB.prepare("UPDATE action_tokens SET used_at=? WHERE user_id=? AND kind='reset_password' AND used_at IS NULL AND EXISTS (SELECT 1 FROM action_tokens consumed WHERE consumed.token_hash=? AND consumed.user_id=? AND consumed.kind='reset_password' AND consumed.used_at IS NULL AND consumed.expires_at>?)").bind(at,row.user_id,tokenHash,row.user_id,at)
  ]);
  if (!results[0].meta.changes) return json({ error: 'invalid_or_expired_token' }, 400);
  await audit(env.DB, row.user_id, 'password_reset'); return json({ ok: true });
}

async function handleAccountDeletion(request, env, current) {
  if (!requireCsrf(request, current.row)) return json({ error: 'csrf_failed' }, 403);
  const ipKey = await rateKey(request, env, 'account-delete-ip');
  if (!ipKey) return json({ error: 'rate_limit_unavailable' }, 503);
  const accountKey = `account-delete-account:${await digest(`${env.RATE_LIMIT_SECRET}:${current.row.id}`)}`;
  const at = now();
  const [ip, account] = await env.DB.batch([
    rateLimitStatement(env.DB, ipKey, 900, at),
    rateLimitStatement(env.DB, accountKey, 900, at)
  ]);
  if (!(Number(ip.results?.[0]?.hit_count) <= 5 && Number(account.results?.[0]?.hit_count) <= 5)) return json({ error: 'rate_limited' }, 429, { 'retry-after': '900' });
  const parsed = await boundedJson(request, 4096);
  if (parsed.tooLarge) return json({ error: 'payload_too_large' }, 413);
  const data = parsed.value;
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      typeof data.current_password !== 'string' || data.current_password.length < 1 || data.current_password.length > 1024 ||
      typeof data.confirm_email !== 'string' || data.confirm_email.length > 320 ||
      data.confirmation !== 'DELETE' || normalizeEmail(data.confirm_email) !== normalizeEmail(current.row.email)) {
    return json({ error: 'account_confirmation_failed' }, 422);
  }
  const credentials = await env.DB.prepare('SELECT password_hash,password_salt FROM users WHERE id=? AND active=1').bind(current.row.id).first();
  const passwordHash = credentials
    ? await derivePassword(data.current_password, credentials.password_salt, Number(env.PASSWORD_ITERATIONS || PASSWORD_ITERATIONS))
    : '';
  if (!credentials || passwordHash !== credentials.password_hash) return json({ error: 'account_confirmation_failed' }, 403);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO audit_events(user_id,event,created_at,metadata_json) VALUES(?,?,?,?)').bind(current.row.id, 'account_deleted', at, '{}'),
    env.DB.prepare('DELETE FROM users WHERE id=? AND active=1').bind(current.row.id)
  ]);
  return json({ ok: true }, 200, { 'set-cookie': secureCookie('', 0) });
}

async function handleProgress(request, env, current) {
  if (!current.row.verified_at) return json({ error: 'email_not_verified' }, 403);
  if (!requireCsrf(request, current.row)) return json({ error: 'csrf_failed' }, 403);
  if (request.method === 'GET') { const result = await env.DB.prepare('SELECT item_id,mode,payload_json,revision,updated_at FROM progress WHERE user_id=? ORDER BY updated_at').bind(current.row.id).all(); return json({ records: result.results.map(row => ({ item_id: row.item_id, mode: row.mode, payload: JSON.parse(row.payload_json), revision: row.revision, updated_at: row.updated_at })) }); }
  const data = await body(request, MAX_PROGRESS_BODY_BYTES); if (data === BODY_TOO_LARGE) return json({ error: 'payload_too_large' }, 413); if (!data || !Array.isArray(data.records) || data.records.length > MAX_PROGRESS_RECORDS) return json({ error: 'invalid_records' }, 422); const accepted = [], conflicts = [];
  for (const incoming of data.records) {
    if (!incoming || !incoming.item_id || !incoming.mode || !incoming.payload || JSON.stringify(incoming.payload).length > MAX_PAYLOAD_BYTES) { conflicts.push({ item_id: incoming?.item_id || null, reason: 'invalid_record' }); continue; }
    const existing = await env.DB.prepare('SELECT payload_json,revision,updated_at FROM progress WHERE user_id=? AND item_id=? AND mode=?').bind(current.row.id, String(incoming.item_id), String(incoming.mode)).first(); const result = mergeProgress(existing && { ...existing }, incoming);
    if (result.status === 'conflict') { conflicts.push({ item_id: incoming.item_id, mode: incoming.mode, reason: result.reason, current: existing }); continue; }
    if (!existing) { const inserted = await env.DB.prepare('INSERT INTO progress(user_id,item_id,mode,payload_json,revision,updated_at) VALUES(?,?,?,?,1,?) ON CONFLICT(user_id,item_id,mode) DO NOTHING').bind(current.row.id, String(incoming.item_id), String(incoming.mode), JSON.stringify(incoming.payload), Number(incoming.updated_at || now())).run(); if (!inserted.meta.changes) { conflicts.push({ item_id: incoming.item_id, mode: incoming.mode, reason: 'concurrent_change' }); continue; } accepted.push({ item_id: incoming.item_id, mode: incoming.mode, revision: 1 }); }
    else { const updated = await env.DB.prepare('UPDATE progress SET payload_json=?,revision=?,updated_at=? WHERE user_id=? AND item_id=? AND mode=? AND revision=?').bind(JSON.stringify(incoming.payload), result.revision, Number(incoming.updated_at || now()), current.row.id, String(incoming.item_id), String(incoming.mode), existing.revision).run(); if (!updated.meta.changes) { conflicts.push({ item_id: incoming.item_id, mode: incoming.mode, reason: 'concurrent_change' }); continue; } accepted.push({ item_id: incoming.item_id, mode: incoming.mode, revision: result.revision }); }
  }
  await audit(env.DB, current.row.id, 'progress_sync', { accepted: accepted.length, conflicts: conflicts.length }); return json({ accepted, conflicts });
}

async function handleCurriculum(request, env, current, url) {
  if (!current.row.verified_at) return json({ error: 'email_not_verified' }, 403);
  const filters = url.searchParams;
  const byIds = filters.has('ids');
  const ids = byIds ? [...new Set(filters.get('ids').split(','))] : [];
  const level = String(url.searchParams.get('level') || '');
  const cursor = Number(url.searchParams.get('cursor') || 0);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 100)));
  const validPage = ['1','2','3','4'].includes(level) && Number.isInteger(cursor) && cursor >= 0 && cursor <= 5000 && Number.isInteger(limit);
  const validIds = ids.length > 0 && ids.length <= 100 && ids.every(id => /^[A-Za-z0-9_.:-]{1,100}$/.test(id));
  if (byIds ? !validIds : !validPage) return json({ error: 'invalid_request' }, 422);
  const ipKey = await rateKey(request, env, 'curriculum-ip');
  if (!ipKey) return json({ error: 'rate_limit_unavailable' }, 503);
  const at = now();
  const [ip, account] = await env.DB.batch([
    rateLimitStatement(env.DB, ipKey, 300, at),
    rateLimitStatement(env.DB, `curriculum-account:${current.row.id}`, 300, at)
  ]);
  if (!(Number(ip.results?.[0]?.hit_count) <= 300 && Number(account.results?.[0]?.hit_count) <= 180)) return json({ error: 'rate_limited' }, 429, { 'retry-after': '300' });
  if (byIds) {
    const placeholders = ids.map(() => '?').join(',');
    const result = await env.DB.prepare(`SELECT payload_json FROM curriculum_words WHERE word_id IN (${placeholders}) ORDER BY level,ordinal`).bind(...ids).all();
    return json({ records: result.results.map(row => JSON.parse(row.payload_json)), next_cursor: null });
  }
  const result = await env.DB.prepare('SELECT ordinal,payload_json FROM curriculum_words WHERE level=? AND ordinal>=? ORDER BY ordinal LIMIT ?').bind(level, cursor, limit + 1).all();
  const rows = result.results || [];
  const page = rows.slice(0, limit);
  return json({ records: page.map(row => JSON.parse(row.payload_json)), next_cursor: rows.length > limit ? Number(page.at(-1).ordinal) + 1 : null });
}

const UNIVERSITY_ID_PATTERN=/^SOY-[A-Z0-9]{2,12}-[A-Z0-9]{3,16}$/;
async function universityWriteAllowed(request,env,current,label,accountLimit=20,ipLimit=30) {
  const ipKey=await rateKey(request,env,`${label}-ip`);if(!ipKey)return null;
  const at=now();const [ip,account]=await env.DB.batch([
    rateLimitStatement(env.DB,ipKey,300,at),
    rateLimitStatement(env.DB,`${label}-account:${current.row.id}`,300,at)
  ]);
  return Number(ip.results?.[0]?.hit_count)<=ipLimit&&Number(account.results?.[0]?.hit_count)<=accountLimit;
}
async function validPublicOffer(db,publicId,programRef='') {
  if(!UNIVERSITY_ID_PATTERN.test(publicId))return false;
  if(programRef)return Boolean(await db.prepare(`SELECT 1 AS ok FROM admin_universities u JOIN university_programs p ON p.university_id=u.id
    WHERE u.public_id=? AND u.status='Published' AND u.public_visible=1 AND p.id=? AND p.status='Published' AND p.offer_status='Available'`).bind(publicId,programRef).first());
  return Boolean(await db.prepare("SELECT 1 AS ok FROM admin_universities WHERE public_id=? AND status='Published' AND public_visible=1").bind(publicId).first());
}
async function universityLearnerRoute(request,env,current,url) {
  if(!current.row.verified_at)return json({error:'email_not_verified'},403);
  const path=url.pathname;
  if(path==='/api/v1/university-favorites'&&request.method==='GET'){
    const rows=await env.DB.prepare(`SELECT f.public_id,f.program_ref,f.created_at FROM university_favorites f
      JOIN admin_universities u ON u.public_id=f.public_id AND u.status='Published' AND u.public_visible=1
      WHERE f.user_id=? AND (f.program_ref='' OR EXISTS(SELECT 1 FROM university_programs p WHERE p.id=f.program_ref AND p.status='Published' AND p.university_id=u.id))
      ORDER BY f.created_at DESC LIMIT 100`).bind(current.row.id).all();
    return json({favorites:rows.results||[]});
  }
  if(path==='/api/v1/university-favorites'&&['POST','DELETE'].includes(request.method)){
    if(!requireCsrf(request,current.row))return json({error:'csrf_failed'},403);
    const allowed=await universityWriteAllowed(request,env,current,'university-favorites',40,60);if(allowed===null)return json({error:'service_unavailable'},503);if(!allowed)return json({error:'rate_limited'},429);
    const parsed=await boundedJson(request,2048);if(parsed.tooLarge)return json({error:'payload_too_large'},413);
    const data=parsed.value;const publicId=String(data?.public_id||'').toUpperCase();const programRef=String(data?.program_ref||'');
    if(!data||!UNIVERSITY_ID_PATTERN.test(publicId)||programRef.length>80)return json({error:'invalid_favorite'},422);
    if(request.method==='POST'&&!await validPublicOffer(env.DB,publicId,programRef))return json({error:'offer_not_available'},404);
    if(request.method==='POST')await env.DB.prepare('INSERT INTO university_favorites(id,user_id,public_id,program_ref,created_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,public_id,program_ref) DO NOTHING').bind(crypto.randomUUID(),current.row.id,publicId,programRef,now()).run();
    else await env.DB.prepare('DELETE FROM university_favorites WHERE user_id=? AND public_id=? AND program_ref=?').bind(current.row.id,publicId,programRef).run();
    return json({ok:true});
  }
  if(path==='/api/v1/university-applications'&&request.method==='GET'){
    const rows=await env.DB.prepare('SELECT id,public_id,program_ref,message,status,created_at,updated_at FROM university_applications WHERE user_id=? ORDER BY created_at DESC LIMIT 50').bind(current.row.id).all();
    return json({applications:rows.results||[]});
  }
  if(path==='/api/v1/university-applications'&&request.method==='POST'){
    if(!requireCsrf(request,current.row))return json({error:'csrf_failed'},403);
    const allowed=await universityWriteAllowed(request,env,current,'university-application',4,12);if(allowed===null)return json({error:'service_unavailable'},503);if(!allowed)return json({error:'rate_limited'},429);
    const parsed=await boundedJson(request,4096);if(parsed.tooLarge)return json({error:'payload_too_large'},413);
    const data=parsed.value;const publicId=String(data?.public_id||'').toUpperCase();const programRef=String(data?.program_ref||'');const message=String(data?.message||'').trim();
    if(!data||!UNIVERSITY_ID_PATTERN.test(publicId)||!programRef||programRef.length>80||message.length>2000)return json({error:'invalid_application'},422);
    if(!await validPublicOffer(env.DB,publicId,programRef))return json({error:'offer_not_available'},404);
    const id=crypto.randomUUID(),at=now();
    try{await env.DB.prepare("INSERT INTO university_applications(id,user_id,public_id,program_ref,message,status,created_at,updated_at) VALUES(?,?,?,?,?,'submitted',?,?)").bind(id,current.row.id,publicId,programRef,message,at,at).run();}
    catch(error){if(String(error?.message||error).includes('UNIQUE constraint failed'))return json({error:'duplicate_application'},409);throw error;}
    await audit(env.DB,current.row.id,'university_application_submitted',{application_id:id,public_id:publicId});
    return json({ok:true,application:{id,public_id:publicId,status:'submitted',created_at:at},notice:'internal_submission_only'},201);
  }
  return null;
}

async function onboardingRoute(request,env,current,url) {
  const path=url.pathname;
  if(!['/api/v1/onboarding','/api/v1/onboarding/proficiency','/api/v1/onboarding/level','/api/v1/placement/start','/api/v1/placement/submit'].includes(path))return null;
  if(!current.row.verified_at)return json({error:'email_not_verified'},403);
  const loadState=()=>env.DB.prepare('SELECT status,current_proficiency,current_level,recommended_level,selected_level,test_skipped,score,total,attempt_id,created_at,updated_at,completed_at FROM learner_onboarding WHERE user_id=?').bind(current.row.id).first();
  if(path==='/api/v1/onboarding'&&request.method==='GET'){
    const state=await loadState();if(!state)return json({error:'onboarding_unavailable'},503);
    let result=null;if(state.status==='test_complete'||state.status==='completed'){
      const attempt=state.attempt_id?await env.DB.prepare("SELECT result_json FROM placement_attempts WHERE id=? AND user_id=? AND status='completed'").bind(state.attempt_id,current.row.id).first():null;
      result=attempt?.result_json?JSON.parse(attempt.result_json):null;
    }
    return json({onboarding:{status:state.status,current_proficiency:state.current_proficiency,current_level:state.current_level,recommended_level:state.recommended_level,selected_level:state.selected_level,test_skipped:Boolean(state.test_skipped),result}});
  }
  if(request.method!=='POST')return null;
  if(!requireCsrf(request,current.row))return json({error:'csrf_failed'},403);
  const allowed=await universityWriteAllowed(request,env,current,'onboarding',8,20);if(allowed===null)return json({error:'service_unavailable'},503);if(!allowed)return json({error:'rate_limited'},429);
  const parsed=await boundedJson(request,24000);if(parsed.tooLarge)return json({error:'payload_too_large'},413);const data=parsed.value;
  if(!data||typeof data!=='object'||Array.isArray(data))return json({error:'invalid_request'},400);
  let state=await loadState();if(!state)return json({error:'onboarding_unavailable'},503);
  if(path==='/api/v1/onboarding/proficiency'){
    if(state.status!=='pending')return json({error:'onboarding_already_started'},409);
    const proficiency=String(data.proficiency||''),at=now();
    if(proficiency==='beginner'){
      const writes=await env.DB.batch([
        env.DB.prepare("UPDATE learner_onboarding SET status='completed',current_proficiency='beginner',current_level=1,recommended_level=1,selected_level=1,test_skipped=1,updated_at=?,completed_at=? WHERE user_id=? AND status='pending'").bind(at,at,current.row.id),
        env.DB.prepare("UPDATE users SET hsk_level='1',updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM learner_onboarding WHERE user_id=? AND status='completed' AND test_skipped=1 AND current_proficiency='beginner')").bind(at,current.row.id,current.row.id)
      ]);
      if(!Number(writes[0].meta?.changes||0))return json({error:'onboarding_already_started'},409);
      return json({ok:true,onboarding:{status:'completed',current_level:1,recommended_level:1,selected_level:1,test_skipped:true}});
    }
    const levelMatch=proficiency.match(/^hsk([1-4])$/);if(!levelMatch)return json({error:'invalid_proficiency'},422);
    const level=Number(levelMatch[1]),saved=await env.DB.prepare("UPDATE learner_onboarding SET status='test_pending',current_proficiency=?,current_level=?,updated_at=? WHERE user_id=? AND status='pending'").bind(proficiency,level,at,current.row.id).run();
    if(!Number(saved.meta?.changes||0))return json({error:'onboarding_already_started'},409);
    return json({ok:true,onboarding:{status:'test_pending',current_level:level}});
  }
  if(path==='/api/v1/placement/start'){
    if(!['test_pending','test_in_progress'].includes(state.status))return json({error:'placement_not_available'},409);
    let attempt=await env.DB.prepare("SELECT id,target_level,questions_json,expires_at FROM placement_attempts WHERE user_id=? AND status='in_progress' AND expires_at>? ORDER BY created_at DESC LIMIT 1").bind(current.row.id,now()).first();
    if(!attempt){
      await env.DB.prepare("UPDATE placement_attempts SET status='expired' WHERE user_id=? AND status='in_progress' AND expires_at<=?").bind(current.row.id,now()).run();
      const bank=await env.DB.prepare('SELECT payload_json FROM curriculum_words WHERE level=? ORDER BY ordinal').bind(String(state.current_level)).all();
      const questions=createPlacementQuestions(bank.results||[],state.current_level,PLACEMENT_QUESTION_COUNT);if(!questions)return json({error:'validated_question_bank_unavailable'},503);
      const id=crypto.randomUUID(),at=now(),expires=at+45*60;
      try{await env.DB.prepare("INSERT INTO placement_attempts(id,user_id,target_level,bank_version,status,questions_json,expires_at,created_at) VALUES(?,?,?,?,'in_progress',?,?,?)").bind(id,current.row.id,state.current_level,PLACEMENT_BANK_VERSION,JSON.stringify(questions),expires,at).run();}
      catch{attempt=await env.DB.prepare("SELECT id,target_level,questions_json,expires_at FROM placement_attempts WHERE user_id=? AND status='in_progress' AND expires_at>? ORDER BY created_at DESC LIMIT 1").bind(current.row.id,now()).first();if(!attempt)return json({error:'placement_start_failed'},503);}
      if(!attempt){attempt={id,target_level:state.current_level,questions_json:JSON.stringify(questions),expires_at:expires};await env.DB.prepare("UPDATE learner_onboarding SET status='test_in_progress',attempt_id=?,updated_at=? WHERE user_id=? AND status IN ('test_pending','test_in_progress')").bind(id,at,current.row.id).run();}
    }
    await env.DB.prepare("UPDATE learner_onboarding SET status='test_in_progress',attempt_id=?,updated_at=? WHERE user_id=? AND status IN ('test_pending','test_in_progress')").bind(attempt.id,now(),current.row.id).run();
    return json({attempt_id:attempt.id,level:Number(attempt.target_level),expires_at:Number(attempt.expires_at),question_count:PLACEMENT_QUESTION_COUNT,questions:publicPlacementQuestions(JSON.parse(attempt.questions_json),current.row.language==='tg'?'tg':current.row.language==='ru'?'ru':'en')});
  }
  if(path==='/api/v1/placement/submit'){
    if(state.status!=='test_in_progress'||!state.attempt_id||data.attempt_id!==state.attempt_id)return json({error:'placement_not_available'},409);
    const attempt=await env.DB.prepare("SELECT id,target_level,questions_json,status,expires_at FROM placement_attempts WHERE id=? AND user_id=?").bind(state.attempt_id,current.row.id).first();
    if(!attempt||attempt.status!=='in_progress')return json({error:'placement_already_submitted'},409);
    if(Number(attempt.expires_at)<=now()){await env.DB.prepare("UPDATE placement_attempts SET status='expired' WHERE id=? AND status='in_progress'").bind(attempt.id).run();await env.DB.prepare("UPDATE learner_onboarding SET status='test_pending',attempt_id=NULL,updated_at=? WHERE user_id=? AND attempt_id=?").bind(now(),current.row.id,attempt.id);return json({error:'placement_expired'},410);}
    const questions=JSON.parse(attempt.questions_json),grade=gradePlacementQuestions(questions,data.answers);if(!grade)return json({error:'invalid_answers'},422);
    const recommendation=recommendedLevel(attempt.target_level,grade),result={correct:grade.correct,total:grade.total,percent:grade.percent,current_level:Number(attempt.target_level),recommended_level:recommendation,strictly_above_80:grade.correct*100>grade.total*80,bank_version:PLACEMENT_BANK_VERSION};
    const at=now(),writes=await env.DB.batch([
      env.DB.prepare("UPDATE placement_attempts SET status='completed',result_json=?,completed_at=? WHERE id=? AND user_id=? AND status='in_progress'").bind(JSON.stringify(result),at,attempt.id,current.row.id),
      env.DB.prepare("UPDATE learner_onboarding SET status='test_complete',recommended_level=?,score=?,total=?,updated_at=? WHERE user_id=? AND status='test_in_progress' AND attempt_id=?").bind(recommendation,grade.correct,grade.total,at,current.row.id,attempt.id)
    ]);
    if(!Number(writes[0].meta?.changes||0)||!Number(writes[1].meta?.changes||0))return json({error:'placement_already_submitted'},409);
    return json({ok:true,result});
  }
  if(path==='/api/v1/onboarding/level'){
    if(state.status!=='test_complete'||!Number.isInteger(Number(data.level)))return json({error:'level_selection_unavailable'},409);
    const selected=Number(data.level);if(![Number(state.current_level),Number(state.recommended_level)].includes(selected))return json({error:'invalid_level_selection'},422);
    const at=now(),writes=await env.DB.batch([
      env.DB.prepare("UPDATE learner_onboarding SET status='completed',selected_level=?,updated_at=?,completed_at=? WHERE user_id=? AND status='test_complete'").bind(selected,at,at,current.row.id),
      env.DB.prepare("UPDATE users SET hsk_level=?,updated_at=? WHERE id=?").bind(String(selected),at,current.row.id)
    ]);
    if(!Number(writes[0].meta?.changes||0))return json({error:'onboarding_already_completed'},409);
    return json({ok:true,onboarding:{status:'completed',selected_level:selected}});
  }
  return null;
}

export async function fetch(request, env) {
  const url = new URL(request.url);
  if (url.pathname === '/api/v1/public-catalogue/v1' && request.method === 'GET') return servePublicCatalogue(env, request);
  const internalLink=await telegramLinkClaim(request,env,url);if(internalLink)return internalLink;
  const headers = cors(request, env); const finish = response => new Response(response.body, { status: response.status, statusText: response.statusText, headers: new Headers({ ...Object.fromEntries(response.headers.entries()), ...headers }) }); if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers }); if (!sameOrigin(request, env)) return json({ error: 'origin_not_allowed' }, 403, headers);
  try {
    const adminResponse = await handleAdminApi(request, env, url);
    if (adminResponse) return finish(adminResponse);
    if (url.pathname.startsWith('/api/v1/university-program-photos/')) return finish(await handleUniversityProgramPhoto(env, url.pathname));
    if (url.pathname === '/api/v1/health') return json({ ok: true, service: 'soyint-account-api', registration_enabled: env.REGISTRATION_ENABLED === 'true' && env.LEGAL_APPROVED === 'true', audio_enabled: env.AUDIO_ENABLED === 'true' && Boolean(env.AUDIO), listening_enabled: env.AUDIO_ENABLED === 'true' && env.LISTENING_ENABLED === 'true' && Boolean(env.AUDIO), four_component_exams_enabled: env.AUDIO_ENABLED === 'true' && env.FOUR_COMPONENT_EXAMS_ENABLED === 'true' && Boolean(env.AUDIO) }, 200, { ...headers, 'cache-control': 'no-store' });
    const publicCertificate=await handlePublicCertificate(request,env,url);if(publicCertificate)return finish(publicCertificate);
    if (url.pathname === '/api/v1/auth/register' && request.method === 'POST') return finish(await handleRegister(request, env));
    if (url.pathname === '/api/v1/auth/verify') {
      if (request.method !== 'POST') return finish(json({ error: 'method_not_allowed' }, 405, { allow: 'POST' }));
      return finish(await handleVerify(request, env));
    }
    if (url.pathname === '/api/v1/auth/resend-verification' && request.method === 'POST') return finish(await handleResendVerification(request, env));
    if (url.pathname === '/api/v1/auth/login' && request.method === 'POST') return finish(await handleLogin(request, env));
    if (url.pathname === '/api/v1/auth/logout' && request.method === 'POST') { const current = await session(request, env); if (!current || !requireCsrf(request, current.row)) return json({ error: 'unauthorized' }, 401, headers); await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await digest(current.token)).run(); await audit(env.DB, current.row.id, 'logout'); return finish(json({ ok: true }, 200, { 'set-cookie': current.qaSession ? QA_SESSION_COOKIE_CLEAR : secureCookie('', 0) })); }
    if (url.pathname === '/api/v1/auth/request-reset' && request.method === 'POST') return finish(await handleResetRequest(request, env));
    if (url.pathname === '/api/v1/auth/reset' && request.method === 'POST') return finish(await handleReset(request, env));
    if (url.pathname === '/api/v1/auth/email-change/verify' && request.method === 'POST') return finish(await confirmEmailChange(request, env));
    const current = await session(request, env); if (!current) return json({ error: 'unauthorized' }, 401, headers);
    if (url.pathname === '/api/v1/me/email-change' && request.method === 'POST') return finish(await requestEmailChange(request, env, current));
    if (url.pathname.startsWith('/api/v1/slm/')) {
      const result = await handleSlmApi(request, env, current, url);
      if (result) return finish(result);
    }
    if (url.pathname.startsWith('/api/v1/audio/')) {
      const response = await handleAudioApi(request, env, current, url);
      if (response) return finish(response);
    }
    if (url.pathname.startsWith('/api/v1/examinations/')) {
      const response = await handleFourComponentExamApi(request, env, current, url);
      if (response) {
        const finalSubmit = url.pathname.match(/^\/api\/v1\/examinations\/final\/([1-4])\/submit$/);
        if (response.ok && finalSubmit && request.method === 'POST') {
          const body = await response.clone().json().catch(() => null);
          if (body?.result?.passed) {
            body.result.certificate = await issueFourComponentCertificate(env, current, Number(finalSubmit[1]), body.result.attempt_id);
            body.result.course_completed = Boolean(body.result.certificate);
          }
          return finish(new Response(JSON.stringify(body), { status: response.status, headers: response.headers }));
        }
        return finish(response);
      }
    }
    const writingDataMatch = url.pathname.match(/^\/hanzi-data\/([^/]+)\.json$/);
    if (writingDataMatch) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method_not_allowed' }, 405, headers);
      if (!current.row.verified_at) return json({ error: 'email_not_verified' }, 403, headers);
      let character;
      try { character = decodeURIComponent(writingDataMatch[1]); }
      catch { return json({ error: 'writing_character_unavailable' }, 404, headers); }
      const reference = WRITING_REFERENCE[character];
      if (!reference || !reference.levels.some(level => level <= Number(current.row.hsk_level))) return json({ error: 'writing_character_unavailable' }, 404, headers);
      const onboarding = await env.DB.prepare('SELECT status FROM learner_onboarding WHERE user_id=?').bind(current.row.id).first();
      if (onboarding?.status !== 'completed') return json({ error: 'onboarding_required' }, 403, headers);
      const ipKey = await rateKey(request, env, 'writing-stroke-data-ip');
      if (!ipKey) return json({ error: 'rate_limit_unavailable' }, 503, headers);
      const at = now();
      const [ipLimit, accountLimit] = await env.DB.batch([
        rateLimitStatement(env.DB, ipKey, 600, at),
        rateLimitStatement(env.DB, `writing-stroke-data-account:${current.row.id}`, 600, at)
      ]);
      if (Number(ipLimit.results?.[0]?.hit_count) > 120 || Number(accountLimit.results?.[0]?.hit_count) > 80) {
        return json({ error: 'rate_limited' }, 429, headers);
      }
      const asset = WRITING_ASSETS[character];
      if (!asset || !Array.isArray(asset.medians)) return json({ error: 'writing_character_unavailable' }, 404, headers);
      return json(request.method === 'HEAD' ? null : asset, 200, { 'cache-control': 'private, no-store', vary: 'Cookie', 'x-content-type-options': 'nosniff' });
    }
    if (url.pathname.startsWith('/api/v1/onboarding') || url.pathname.startsWith('/api/v1/placement')) {
      const result=await onboardingRoute(request,env,current,url);if(result)return finish(result);
    }
    if (url.pathname.startsWith('/api/v1/me/roadmap') || url.pathname.startsWith('/api/v1/me/certificates') || url.pathname==='/api/v1/me/certification-requirements' || url.pathname.startsWith('/api/v1/exams/') || url.pathname.startsWith('/api/v1/learning/') || url.pathname.startsWith('/api/v1/review-tests/')) {
      const result=await handleLearnerCourseApi(request,env,current,url);if(result)return finish(result);
    }
    if (url.pathname === '/api/v1/universities' && request.method === 'GET') {
      if (!current.row.verified_at) return json({ error: 'email_not_verified' }, 403, headers);
      let academicProfile = null;
      if (url.searchParams.get('sort') === 'eligibility') {
        const saved = await env.DB.prepare('SELECT profile_json FROM learner_academic_profiles WHERE user_id=?').bind(current.row.id).first();
        academicProfile = saved ? validateAcademicProfile(JSON.parse(saved.profile_json)) : null;
      }
      return finish(await handlePublicUniversities(env, url, academicProfile));
    }
    if (url.pathname === '/api/v1/me/academic-profile' && request.method === 'GET') {
      if (!current.row.verified_at) return json({ error: 'email_not_verified' }, 403, headers);
      const saved = await env.DB.prepare('SELECT profile_json,revision,updated_at FROM learner_academic_profiles WHERE user_id=?').bind(current.row.id).first();
      return finish(json({ profile: saved ? JSON.parse(saved.profile_json) : null, revision: Number(saved?.revision || 0), updated_at: saved?.updated_at || null }));
    }
    if (url.pathname === '/api/v1/me/academic-profile' && request.method === 'PUT') {
      if (!current.row.verified_at) return json({ error: 'email_not_verified' }, 403, headers);
      if (!requireCsrf(request, current.row)) return json({ error: 'csrf_failed' }, 403, headers);
      const parsed = await boundedJson(request, 20000);
      if (parsed.tooLarge) return json({ error: 'payload_too_large' }, 413, headers);
      const profile = validateAcademicProfile(parsed.value?.profile);
      if (!profile || !Number.isInteger(parsed.value?.expected_revision) || parsed.value.expected_revision < 0) return json({ error: 'invalid_academic_profile' }, 422, headers);
      const allowed = await universityWriteAllowed(request, env, current, 'academic-profile', 10, 20);
      if (allowed === null) return json({ error: 'service_unavailable' }, 503, headers);
      if (!allowed) return json({ error: 'rate_limited' }, 429, headers);
      const existing = await env.DB.prepare('SELECT revision FROM learner_academic_profiles WHERE user_id=?').bind(current.row.id).first();
      if (Number(existing?.revision || 0) !== parsed.value.expected_revision) return json({ error: 'revision_conflict' }, 409, headers);
      const at = now(), serialized = JSON.stringify(profile);
      try {
        if (existing) {
          const updated = await env.DB.prepare('UPDATE learner_academic_profiles SET profile_json=?,revision=revision+1,updated_at=? WHERE user_id=? AND revision=?').bind(serialized, at, current.row.id, existing.revision).run();
          if (Number(updated.meta?.changes || 0) !== 1) return json({ error: 'revision_conflict' }, 409, headers);
        }
        else await env.DB.prepare('INSERT INTO learner_academic_profiles(user_id,profile_json,revision,created_at,updated_at) VALUES(?,?,1,?,?)').bind(current.row.id, serialized, at, at).run();
      } catch { return json({ error: 'revision_conflict' }, 409, headers); }
      return finish(json({ ok: true, profile, revision: Number(existing?.revision || 0) + 1, updated_at: at }));
    }
    if (url.pathname === '/api/v1/me/academic-profile' && request.method === 'DELETE') {
      if (!current.row.verified_at) return json({ error: 'email_not_verified' }, 403, headers);
      if (!requireCsrf(request, current.row)) return json({ error: 'csrf_failed' }, 403, headers);
      const parsed = await boundedJson(request, 1024);
      if (parsed.tooLarge || !Number.isInteger(parsed.value?.expected_revision) || parsed.value.expected_revision < 0) return json({ error: 'invalid_academic_profile' }, 422, headers);
      const result = await env.DB.prepare('DELETE FROM learner_academic_profiles WHERE user_id=? AND revision=?').bind(current.row.id, parsed.value.expected_revision).run();
      if (!Number(result.meta?.changes || 0) && parsed.value.expected_revision !== 0) return json({ error: 'revision_conflict' }, 409, headers);
      return finish(json({ ok: true, revision: 0 }));
    }
    if (url.pathname === '/api/v1/universities/eligibility' && request.method === 'POST') {
      if (!current.row.verified_at) return json({ error: 'email_not_verified' }, 403, headers);
      if (!requireCsrf(request, current.row)) return json({ error: 'csrf_failed' }, 403, headers);
      if (Number(request.headers.get('Content-Length') || 0) > 8192) return json({ error: 'payload_too_large' }, 413, headers);
      const ipKey = await rateKey(request, env, 'university-eligibility-ip');
      if (!ipKey) return json({ error: 'service_unavailable' }, 503, headers);
      const at = now();
      const [ip, account] = await env.DB.batch([
        rateLimitStatement(env.DB, ipKey, 300, at),
        rateLimitStatement(env.DB, `university-eligibility-account:${current.row.id}`, 300, at)
      ]);
      if (!(Number(ip.results?.[0]?.hit_count) <= 30 && Number(account.results?.[0]?.hit_count) <= 20)) return json({ error: 'rate_limited' }, 429, headers);
      const parsed = await boundedJson(request, 8192);
      if (parsed.tooLarge) return json({ error: 'payload_too_large' }, 413, headers);
      if (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) return json({ error: 'invalid_json' }, 400, headers);
      return finish(await handleUniversityEligibility(env, parsed.value));
    }
    if(url.pathname==='/api/v1/universities/eligibility-order'&&request.method==='POST'){
      if(!current.row.verified_at)return json({error:'email_not_verified'},403,headers);
      if(!requireCsrf(request,current.row))return json({error:'csrf_failed'},403,headers);
      const parsed=await boundedJson(request,8192);if(parsed.tooLarge)return json({error:'payload_too_large'},413,headers);
      if(!parsed.value||typeof parsed.value!=='object'||Array.isArray(parsed.value))return json({error:'invalid_json'},400,headers);
      const allowed=await universityWriteAllowed(request,env,current,'university-eligibility-sort',8,15);if(allowed===null)return json({error:'service_unavailable'},503,headers);if(!allowed)return json({error:'rate_limited'},429,headers);
      return finish(await handleUniversityEligibilityOrder(env,parsed.value));
    }
    if(url.pathname.startsWith('/api/v1/university-favorites')||url.pathname.startsWith('/api/v1/university-applications')){
      const result=await universityLearnerRoute(request,env,current,url);if(result)return finish(result);
    }
    if (url.pathname === '/api/v1/auth/renew' && request.method === 'POST') return finish(await renewSession(request, env, current));
    if (url.pathname === '/api/v1/curriculum/words' && request.method === 'GET') return finish(await handleCurriculum(request, env, current, url));
    if (url.pathname === '/api/v1/me' && request.method === 'GET') { const onboarding=await env.DB.prepare('SELECT status,current_level,selected_level FROM learner_onboarding WHERE user_id=?').bind(current.row.id).first();return finish(json({ user: { id: current.row.id, email: current.row.email, display_name: current.row.display_name, language: current.row.language, hsk_level: current.row.hsk_level, verified: Boolean(current.row.verified_at) }, onboarding:{status:onboarding?.status||'completed',required:onboarding?.status!=='completed'}, csrf_token: current.row.csrf_token, renewal_due: Boolean(renewalExpiry(current, now())) })); }
    if (url.pathname === '/api/v1/me' && request.method === 'PUT') {
      if (!requireCsrf(request, current.row)) return json({ error: 'csrf_failed' }, 403, headers);
      const data = await body(request, 8192);
      if (data === BODY_TOO_LARGE) return json({ error: 'payload_too_large' }, 413, headers);
      if (!data || typeof data !== 'object' || Array.isArray(data) ||
          (Object.hasOwn(data, 'display_name') && (typeof data.display_name !== 'string' || data.display_name.length > 120)) ||
          (Object.hasOwn(data, 'language') && !['en','ru','tg'].includes(data.language)) ||
          (Object.hasOwn(data, 'hsk_level') && !['1','2','3','4'].includes(data.hsk_level))) return json({ error: 'invalid_profile' }, 422, headers);
      await env.DB.prepare('UPDATE users SET display_name=COALESCE(?,display_name),language=COALESCE(?,language),hsk_level=COALESCE(?,hsk_level),updated_at=? WHERE id=?').bind(data.display_name ?? null, data.language ?? null, data.hsk_level ?? null, now(), current.row.id).run();
      return finish(json({ ok: true }));
    }
    if (url.pathname === '/api/v1/progress' && ['GET','POST'].includes(request.method)) return finish(await handleProgress(request, env, current));
    if (url.pathname.startsWith('/api/v1/friends')) { const result = await friendsRoute(request, env, current, url); if (result) return finish(result); }
    if (url.pathname.startsWith('/api/v1/telegram-link')) { const result = await telegramLinkRoute(request, env, current, url); if (result) return finish(result); }
    if (url.pathname === '/api/v1/me/streak' && request.method === 'GET') return finish(json(await learnerStreak(env.DB, current.row.id)));
    if (url.pathname === '/api/v1/me/timezone' && request.method === 'PUT') {
      if (!requireCsrf(request, current.row)) return json({ error: 'csrf_failed' }, 403, headers);
      const parsed = await boundedJson(request, 256);
      if (parsed.tooLarge) return json({ error: 'payload_too_large' }, 413, headers);
      const timezone = parsed.value?.timezone;
      if (!validTimezone(timezone)) return json({ error: 'invalid_timezone' }, 422, headers);
      await env.DB.prepare('INSERT INTO learner_preferences(user_id,timezone,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET timezone=excluded.timezone,updated_at=excluded.updated_at').bind(current.row.id,timezone,now()).run();
      return finish(json(await learnerStreak(env.DB, current.row.id)));
    }
    if (url.pathname === '/api/v1/account' && request.method === 'DELETE') return finish(await handleAccountDeletion(request, env, current));
    return json({ error: 'not_found' }, 404, headers);
  } catch { console.error(JSON.stringify({ event: 'soyint-api-error' })); return json({ error: 'internal_error' }, 500, headers); }
}

export default { fetch, async scheduled(event, env) { if (event.cron === '17 */6 * * *') await refreshPublicCatalogue(env); if (event.cron === '43 * * * *') await maintainRateLimitRetention(env.DB); } };

