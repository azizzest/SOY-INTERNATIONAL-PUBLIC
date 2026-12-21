import { PRIVATE_PINS } from './release-private-data.js';
import { DERIVED_MANIFEST_SHA256, DERIVED_PINS } from './practice-derived-pins.js';
import { practiceExpansionTokenValid } from './practice-expansion-import.js';
import { CANONICAL_AUDIO_WORD_ID } from './canonical-audio-word-id.js';
const isCanonicalAudioWordId = (id, level) => CANONICAL_AUDIO_WORD_ID.test(id || '') && (!id.startsWith('BOOKVOC-HSK') || Number(id[11]) === Number(level));

const pins = new Map(DERIVED_PINS.map(pin => [pin.asset_id, pin]));
const sha256 = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
  .map(x => x.toString(16).padStart(2, '0')).join('');
const reply = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' }
});
export function derivedKey(pin) {
  return 'slm-practice-derived/v1/' + pin.asset_id + '/' + pin.sha256 + '.wav';
}
export function validDerivedWav(bytes) {
  if (bytes.length < 44) return false;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = offset => String.fromCharCode(...bytes.slice(offset, offset + 4));
  return tag(0) === 'RIFF' && v.getUint32(4, true) + 8 === bytes.length && tag(8) === 'WAVE'
    && tag(12) === 'fmt ' && v.getUint16(20, true) === 1 && v.getUint16(22, true) === 1
    && v.getUint32(24, true) === 24000 && v.getUint16(34, true) === 16 && tag(36) === 'data'
    && v.getUint32(40, true) + 44 === bytes.length;
}
async function boundedBytes(request, expected) {
  const length = request.headers.get('content-length');
  if (length !== null && Number(length) !== expected || !request.body) return null;
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > expected) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } catch { return null; }
  if (size !== expected) return null;
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}
export async function importDerivedAudio(request, env, assetId) {
  if (env.AUDIO_PRACTICE_DERIVED_IMPORT_ENABLED !== 'true') return reply({ error: 'disabled' }, 404);
  if (!practiceExpansionTokenValid(request, env)) return reply({ error: 'unauthorized' }, 401);
  const pin = pins.get(assetId);
  if (request.method !== 'PUT' || !pin || request.headers.get('content-type') !== 'audio/wav') return reply({ error: 'invalid_request' }, 400);
  if (!env.DB || !env.AUDIO) return reply({ error: 'bindings_unavailable' }, 503);
  const bytes = await boundedBytes(request, pin.bytes);
  if (!bytes || !validDerivedWav(bytes) || await sha256(bytes) !== pin.sha256) return reply({ error: 'derived_digest_mismatch' }, 422);
  try {
    if (pin.word_id) {
      if (!isCanonicalAudioWordId(pin.word_id, pin.level)) return reply({ error: 'invalid_binding' }, 409);
      const member = await env.DB.prepare(`SELECT m.word_id, a.content_sha256 FROM slm_curriculum_memberships m
        LEFT JOIN slm_audio_assets a ON a.level=m.level AND a.word_id=m.word_id
        WHERE m.level=? AND m.word_id=?`).bind(pin.level, pin.word_id).first();
      if (!member || member.content_sha256) return reply({ error: 'binding_missing_or_occupied' }, 409);
    }
    const previous = await env.DB.prepare('SELECT * FROM slm_practice_derived_audio WHERE asset_id=?').bind(assetId).first();
    if (previous && (previous.content_sha256 !== pin.sha256 || previous.manifest_sha256 !== DERIVED_MANIFEST_SHA256)) return reply({ error: 'row_conflict' }, 409);
    const source = await env.AUDIO.get('corpus/v1/sha256/' + pin.source_sha256 + '.mp3');
    if (!source || await sha256(await source.arrayBuffer()) !== pin.source_sha256) return reply({ error: 'source_digest_mismatch' }, 409);
    const key = derivedKey(pin), existing = await env.AUDIO.get(key);
    if (existing && (Number(existing.size) !== pin.bytes || await sha256(await existing.arrayBuffer()) !== pin.sha256
        || existing.customMetadata?.sha256 !== pin.sha256 || existing.customMetadata?.manifest_sha256 !== DERIVED_MANIFEST_SHA256)) {
      return reply({ error: 'object_conflict' }, 409);
    }
    if (!existing) await env.AUDIO.put(key, bytes, { httpMetadata: { contentType: 'audio/wav' },
      customMetadata: { sha256: pin.sha256, manifest_sha256: DERIVED_MANIFEST_SHA256 } });
    const stamped = await env.AUDIO.head(key);
    if (!stamped || Number(stamped.size) !== pin.bytes || stamped.customMetadata?.sha256 !== pin.sha256
        || stamped.customMetadata?.manifest_sha256 !== DERIVED_MANIFEST_SHA256) return reply({ error: 'object_metadata_mismatch' }, 409);
    if (!previous) {
      const provenance = JSON.stringify({ scope: 'non_graded_practice', pronunciation_verified: false, graded_eligible: false,
        source_technical_qa: 'PASS_AFINFO_MP3_24000HZ_MONO', transformation: 'pcm_boundary_trim_screen_v1',
        manifest_sha256: DERIVED_MANIFEST_SHA256, source_sha256: pin.source_sha256,
        source_corpus_manifest_sha256: PRIVATE_PINS[22],
        canonical_mappings_sha256: PRIVATE_PINS[23],
        founder_attestation_sha256: PRIVATE_PINS[24],
        source_record_sha256: pin.source_record_sha256, character_codepoint: pin.character_codepoint, ...pin.provenance });
      await env.DB.prepare(`INSERT INTO slm_practice_derived_audio
        (asset_id,level,word_id,character_codepoint,storage_key,content_sha256,byte_length,source_sha256,manifest_sha256,provenance_json,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(assetId,pin.level,pin.word_id,pin.character_codepoint,key,pin.sha256,pin.bytes,
          pin.source_sha256,DERIVED_MANIFEST_SHA256,provenance,Math.floor(Date.now()/1000)).run();
    }
    return reply({ ok: true, asset_id: assetId, already_present: !!previous, scope: 'non_graded_practice' });
  } catch { return reply({ error: 'derived_import_failed' }, 409); }
}
export function derivedRowValid(row) {
  const pin = pins.get(row?.asset_id);
  return !!pin && row.manifest_sha256 === DERIVED_MANIFEST_SHA256 && row.content_sha256 === pin.sha256
    && Number(row.byte_length) === pin.bytes && row.source_sha256 === pin.source_sha256
    && row.storage_key === derivedKey(pin) && row.word_id === pin.word_id
    && row.level === pin.level && row.character_codepoint === pin.character_codepoint;
}
export async function derivedWordRows(db, level, ids) {
  if (!ids.length) return [];
  const rows = await db.prepare('SELECT * FROM slm_practice_derived_audio WHERE level=? AND word_id IN (' + ids.map(() => '?').join(',') + ')')
    .bind(level, ...ids).all();
  return (rows.results || []).filter(derivedRowValid);
}
export async function serveDerivedAudio(request, bucket, row) {
  if (!bucket || !derivedRowValid(row)) return null;
  const rangeHeader = request.headers.get('range');
  let range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    const size = Number(row.byte_length);
    if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { 'content-range': 'bytes */' + size, 'cache-control': 'private, no-store' } });
    const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || end >= size)
      return new Response(null, { status: 416, headers: { 'content-range': 'bytes */' + size, 'cache-control': 'private, no-store' } });
    range = { offset: start, length: end - start + 1 };
  }
  const object = await bucket.get(row.storage_key, range ? { range } : undefined);
  if (!object || Number(object.size) !== Number(row.byte_length) || object.customMetadata?.sha256 !== row.content_sha256
      || object.customMetadata?.manifest_sha256 !== DERIVED_MANIFEST_SHA256) return null;
  return new Response(object.body, { status: range ? 206 : 200, headers: { 'content-type': 'audio/wav', 'content-length': String(range?.length ?? row.byte_length),
    'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
    'vary': 'Cookie', 'accept-ranges': 'bytes', ...(range ? { 'content-range': 'bytes ' + range.offset + '-' + (range.offset + range.length - 1) + '/' + row.byte_length } : {}), etag: '"' + row.content_sha256 + '"' } });
}
export async function handleDerivedCharacter(request, env, current, url) {
  const match = /^\/api\/v1\/slm\/derived-character-audio\/([a-f0-9]{32})$/.exec(url.pathname);
  if (!match) return null;
  if (request.method !== 'GET' || env.AUDIO_PRACTICE_PLAYBACK_ENABLED !== 'true' || env.AUDIO_PRACTICE_DERIVED_PLAYBACK_ENABLED !== 'true' || !current?.row?.verified_at
      || url.search) return reply({ error: 'audio_unavailable' }, 404);
  const pin = pins.get(match[1]);
  if (!pin?.character_codepoint) return reply({ error: 'audio_unavailable' }, 404);
  const row = await env.DB.prepare('SELECT * FROM slm_practice_derived_audio WHERE asset_id=? AND character_codepoint IS NOT NULL').bind(match[1]).first();
  if (!derivedRowValid(row)) return reply({ error: 'audio_unavailable' }, 404);
  const at = Math.floor(Date.now()/1000);
  const logged = await env.DB.prepare(`INSERT INTO slm_practice_derived_access(id,user_id,requested_at)
    SELECT ?,?,? WHERE (SELECT COUNT(*) FROM slm_practice_derived_access WHERE user_id=? AND requested_at>?) < 50`)
    .bind(crypto.randomUUID(),current.row.id,at,current.row.id,at-3600).run();
  if (!Number(logged.meta?.changes || 0)) return reply({ error: 'audio_rate_limited' }, 429);
  return await serveDerivedAudio(request, env.AUDIO || env.SLM_AUDIO_BUCKET, row) || reply({ error: 'audio_unavailable' }, 404);
}
