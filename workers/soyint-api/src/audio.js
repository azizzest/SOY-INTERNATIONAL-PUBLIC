import { manifestEntryIsValid, serveManifestAudio } from './audio-manifest.js';

const APPROVED = new Set(['founder_approved', 'human_approved', 'verified', 'approved']);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
}

function rateStatement(db, key, at) {
  return db.prepare(`INSERT INTO rate_limits(key,window_start,hit_count) VALUES(?,?,1)
    ON CONFLICT(key) DO UPDATE SET window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END,
    hit_count=CASE WHEN window_start<=? THEN 1 ELSE hit_count+1 END RETURNING hit_count`).bind(key, at, at - 600, at - 600);
}

export async function readAllowed(request, env, userId, label = 'audio', accountLimit = 120, ipLimit = 240) {
  const secret = String(env.RATE_LIMIT_SECRET || '').trim();
  if (!secret || /^(configure-me|REPLACE_)/i.test(secret)) return null;
  const encoder = new TextEncoder();
  const hash = async value => {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
    return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  };
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const at = Math.floor(Date.now() / 1000);
  const [ipKey, accountKey] = await Promise.all([hash(`${secret}:${ip}`), hash(`${secret}:audio-account:${userId}`)]);
  const results = await env.DB.batch([
    rateStatement(env.DB, `${label}-ip:${ipKey}`, at),
    rateStatement(env.DB, `${label}-account:${accountKey}`, at)
  ]);
  return Number(results[0]?.results?.[0]?.hit_count) <= ipLimit && Number(results[1]?.results?.[0]?.hit_count) <= accountLimit;
}

export async function handleAudioApi(request, env, current, url) {
  const match = url.pathname.match(/^\/api\/v1\/audio\/words\/([1-4])\/([A-Za-z0-9_-]{3,80})$/);
  if (!match) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method_not_allowed' }, 405);
  if (!current.row.verified_at) return json({ error: 'email_not_verified' }, 403);
  const level = Number(match[1]);
  if (level > Number(current.row.hsk_level)) return json({ error: 'audio_unavailable' }, 404);
  const onboarding = await env.DB.prepare('SELECT status FROM learner_onboarding WHERE user_id=?').bind(current.row.id).first();
  if (onboarding?.status !== 'completed') return json({ error: 'onboarding_required' }, 403);
  if (env.AUDIO_ENABLED !== 'true' || env.LISTENING_ENABLED !== 'true' || !env.AUDIO) return json({ error: 'audio_unavailable' }, 503);
  const allowed = await readAllowed(request, env, current.row.id);
  if (allowed === null) return json({ error: 'service_unavailable' }, 503);
  if (!allowed) return json({ error: 'rate_limited' }, 429);
  const row = await env.DB.prepare('SELECT payload_json FROM curriculum_words WHERE word_id=? AND level=?').bind(match[2], String(level)).first();
  if (!row) return json({ error: 'audio_unavailable' }, 404);
  let payload;
  try { payload = JSON.parse(row.payload_json); } catch { return json({ error: 'audio_unavailable' }, 404); }
  if (!APPROVED.has(String(payload.verification_status || '').toLowerCase())) return json({ error: 'audio_unavailable' }, 404);
  const asset = await env.DB.prepare("SELECT * FROM slm_audio_assets WHERE level=? AND word_id=? AND status='published'").bind(level, match[2]).first();
  if (!manifestEntryIsValid(asset, level, match[2])) return json({ error: 'audio_unavailable' }, 404);
  const response = await serveManifestAudio(request, env.AUDIO, asset);
  return response || json({ error: 'audio_unavailable' }, 404);
}
