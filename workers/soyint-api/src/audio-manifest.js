import { PRIVATE_PINS } from './release-private-data.js';
import { SCREEN_WORD_PINS } from './listening-practice-pins.js';
import { CANONICAL_AUDIO_WORD_ID } from './canonical-audio-word-id.js';

const EXTENSION_BY_TYPE = Object.freeze({
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/webm': 'webm'
});

const REVIEW_APPROVALS = Object.freeze({
  mapping: 'accepted',
  pronunciation: 'accepted',
  acoustics: 'accepted',
  rights: 'approved',
  source_license: 'approved',
  voice_consent: 'approved'
});

const PRACTICE_EXPANSION_INDEX_SHA256 = PRIVATE_PINS[0];
const PRACTICE_EXPANSION_BATCHES = new Set([
  PRIVATE_PINS[1],
  PRIVATE_PINS[2],
  PRIVATE_PINS[3],
  PRIVATE_PINS[4],
  PRIVATE_PINS[5],
  PRIVATE_PINS[6],
  PRIVATE_PINS[7],
  PRIVATE_PINS[8],
  PRIVATE_PINS[9],
  PRIVATE_PINS[10],
  PRIVATE_PINS[11],
  PRIVATE_PINS[12],
  PRIVATE_PINS[13],
  PRIVATE_PINS[14],
  PRIVATE_PINS[15],
  PRIVATE_PINS[16],
  PRIVATE_PINS[17],
  PRIVATE_PINS[18],
  PRIVATE_PINS[19],
  PRIVATE_PINS[20],
  PRIVATE_PINS[21],
]);

function acceptanceIsComplete(row) {
  try {
    const acceptance = JSON.parse(row.acceptance_json || 'null');
    if (!acceptance || acceptance.sha256 !== row.content_sha256
        || Number(acceptance.level) !== Number(row.level) || acceptance.word_id !== row.word_id) return false;
    if (row.release_scope === 'non_graded_practice') {
      return Number(row.pronunciation_verified) === 0 && acceptance.schema_version === 3
        && acceptance.release_scope === 'non_graded_practice' && acceptance.pronunciation_verified === false
        && acceptance.graded_eligible === false && /^[a-f0-9]{64}$/.test(acceptance.batch_sha256 || '')
        && /^[a-f0-9]{64}$/.test(acceptance.r2_upload_receipt_sha256 || '')
        && /^[a-f0-9]{64}$/.test(acceptance.founder_attestation_sha256 || '')
        && /^[a-f0-9]{64}$/.test(acceptance.corpus_manifest_sha256 || '')
        && /^[a-f0-9]{64}$/.test(acceptance.canonical_mappings_sha256 || '')
        && acceptance.technical_qa === 'PASS_AFINFO_MP3_24000HZ_MONO';
    }
    if (row.release_scope !== 'graded' || Number(row.pronunciation_verified) !== 1 || acceptance.schema_version !== 2) return false;
    return Object.entries(REVIEW_APPROVALS).every(([field, required]) => {
      const entry = acceptance[field];
      return entry?.review_schema_version === 2 && entry?.status === required && Number.isInteger(Number(entry.reviewed_at)) && Number(entry.reviewed_at) > 0
        && typeof entry.reviewer_id === 'string' && /^[A-Za-z0-9._:-]{3,96}$/.test(entry.reviewer_id)
        && /^[a-f0-9]{64}$/.test(entry.evidence_sha256 || '');
    });
  } catch {
    return false;
  }
}

export function manifestEntryIsValid(row, level, wordId) {
  if (!row || Number(row.level) !== Number(level) || row.word_id !== wordId || row.status !== 'published') return false;
  if (!Number.isInteger(Number(row.verified_at)) || Number(row.verified_at) <= 0) return false;
  if (!/^[a-f0-9]{64}$/.test(row.content_sha256 || '') || !Number.isInteger(Number(row.byte_length)) || Number(row.byte_length) < 1 || Number(row.byte_length) > 2_000_000) return false;
  if (!['lexical', 'contextual'].includes(row.pronunciation_type) || !['zh', 'cmn'].includes(row.language)) return false;
  try {
    const a=JSON.parse(row.acceptance_json || '{}');
    if (a.screened_word===true && SCREEN_WORD_PINS.has(a.batch_sha256) && row.release_scope==='non_graded_practice'
        && typeof a.object_etag==='string' && a.object_etag.length>0
        && row.storage_key==='corpus/v1/sha256/'+row.content_sha256+'.mp3' && row.media_type==='audio/mpeg')
      return CANONICAL_AUDIO_WORD_ID.test(wordId) && acceptanceIsComplete(row);
  } catch { return false; }
  const match = /^slm-audio\/v1\/([1-4])\/(WORD-\d{6}|BOOKVOC-HSK[1-4]-[a-f0-9]{12}|BOOKVOC-[a-f0-9]{24})\/([a-f0-9]{64})\.(mp3|m4a|ogg|wav|webm)$/.exec(row.storage_key || '');
  return Boolean(match && CANONICAL_AUDIO_WORD_ID.test(row.word_id || '') && Number(match[1]) === Number(level) && match[2] === wordId
    && match[3] === row.content_sha256 && match[4] === EXTENSION_BY_TYPE[row.media_type] && acceptanceIsComplete(row));
}

export function gradedAssessmentAudioIsValid(row, level, wordId) {
  return row?.release_scope === 'graded' && Number(row?.pronunciation_verified) === 1
    && manifestEntryIsValid(row, level, wordId);
}

export function practiceAudioBinding(env) {
  try {
    const binding = JSON.parse(env?.AUDIO_PRACTICE_RELEASE || '');
    const keys = ['schema_version', 'policy_id', 'founder_attestation_sha256', 'batch_sha256', 'r2_upload_receipt_sha256',
      'corpus_manifest_sha256', 'asset_count', 'canonical_mappings_sha256', 'mapping_rows', 'allowed_use'];
    if (!binding || typeof binding !== 'object' || Array.isArray(binding)
        || Object.keys(binding).length !== keys.length || keys.some(key => !Object.hasOwn(binding, key))
        || binding.schema_version !== 1 || binding.policy_id !== 'founder-attested-nongraded-ai-practice-v1'
        || binding.allowed_use !== 'non_graded_practice' || !Number.isInteger(binding.asset_count) || binding.asset_count < 1
        || !Number.isInteger(binding.mapping_rows) || binding.mapping_rows < binding.asset_count
        || ['founder_attestation_sha256', 'batch_sha256', 'r2_upload_receipt_sha256', 'corpus_manifest_sha256', 'canonical_mappings_sha256']
          .some(key => !/^[a-f0-9]{64}$/.test(binding[key] || ''))) return null;
    return binding;
  } catch { return null; }
}

export function practiceManifestEntryIsValid(row, level, wordId, env) {
  const binding = practiceAudioBinding(env);
  if (!binding || row?.release_scope !== 'non_graded_practice' || Number(row?.pronunciation_verified) !== 0
      || !manifestEntryIsValid(row, level, wordId)) return false;
  try {
    const acceptance = JSON.parse(row.acceptance_json || 'null');
    const screened = acceptance?.screened_word === true && SCREEN_WORD_PINS.has(acceptance?.batch_sha256);
    const expansion = acceptance?.expansion_index_sha256 === PRACTICE_EXPANSION_INDEX_SHA256
      && PRACTICE_EXPANSION_BATCHES.has(acceptance?.batch_sha256);
    return acceptance?.manifest_sha256 === acceptance?.batch_sha256
      && (expansion || screened || acceptance?.batch_sha256 === binding.batch_sha256)
      && acceptance?.founder_attestation_sha256 === binding.founder_attestation_sha256
      && (expansion || screened || acceptance?.r2_upload_receipt_sha256 === binding.r2_upload_receipt_sha256)
      && /^[a-f0-9]{64}$/.test(acceptance?.r2_upload_receipt_sha256 || '')
      && acceptance?.corpus_manifest_sha256 === binding.corpus_manifest_sha256
      && acceptance?.canonical_mappings_sha256 === binding.canonical_mappings_sha256
      && acceptance?.graded_eligible === false && acceptance?.pronunciation_verified === false;
  } catch { return false; }
}

function parseRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(value || ''));
  if (!match || (!match[1] && !match[2])) return null;
  let start, end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix < 1) return null;
    start = Math.max(0, size - suffix); end = size - 1;
  } else {
    start = Number(match[1]); end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return null;
  return { offset: start, length: Math.min(end, size - 1) - start + 1, end: Math.min(end, size - 1) };
}

function responseHeaders(asset, length = asset.byte_length) {
  return {
    'content-type': asset.media_type,
    'content-length': String(length),
    'cache-control': 'private, no-store',
    'etag': `"${asset.content_sha256}"`,
    'x-content-type-options': 'nosniff',
    'cross-origin-resource-policy': 'same-origin',
    'vary': 'Cookie',
    'accept-ranges': 'bytes'
  };
}

function objectMatchesManifest(object, asset) {
  let manifestSha256;
  try { manifestSha256 = JSON.parse(asset.acceptance_json || '{}')?.manifest_sha256; } catch { return false; }
  const acceptance=JSON.parse(asset.acceptance_json || '{}');
  if (acceptance.screened_word === true && SCREEN_WORD_PINS.has(acceptance.batch_sha256)) return Boolean(object && Number(object.size)===Number(asset.byte_length) && object.etag===acceptance.object_etag);
  return Boolean(object && Number(object.size) === Number(asset.byte_length)
    && object.customMetadata?.sha256 === asset.content_sha256
    && /^[a-f0-9]{64}$/.test(manifestSha256 || '')
    && object.customMetadata?.manifest_sha256 === manifestSha256);
}

export async function serveManifestAudio(request, bucket, asset) {
  if (!bucket || !manifestEntryIsValid(asset, asset.level, asset.word_id)) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { 'allow': 'GET, HEAD', 'cache-control': 'private, no-store' } });

  try {
    const rangeHeader = request.headers.get('range');
    if (request.method === 'HEAD' || rangeHeader) {
      const head = await bucket.head(asset.storage_key);
      if (!objectMatchesManifest(head, asset)) return null;
      if (request.method === 'HEAD') return new Response(null, { status: 200, headers: responseHeaders(asset) });
      const range = parseRange(rangeHeader, Number(asset.byte_length));
      if (!range) return new Response(null, { status: 416, headers: { ...responseHeaders(asset, 0), 'content-range': `bytes */${asset.byte_length}` } });
      const object = await bucket.get(asset.storage_key, { range: { offset: range.offset, length: range.length } });
      if (!object || (JSON.parse(asset.acceptance_json || '{}').screened_word === true ? object.etag !== JSON.parse(asset.acceptance_json).object_etag : object.customMetadata?.sha256 !== asset.content_sha256)) return null;
      return new Response(object.body, { status: 206, headers: { ...responseHeaders(asset, range.length), 'content-range': `bytes ${range.offset}-${range.end}/${asset.byte_length}` } });
    }

    const object = await bucket.get(asset.storage_key);
    if (!objectMatchesManifest(object, asset)) return null;
    return new Response(object.body, { status: 200, headers: responseHeaders(asset) });
  } catch {
    return null;
  }
}
