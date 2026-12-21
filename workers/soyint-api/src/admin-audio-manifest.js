import { readBoundedJson } from './request-body.js';

const MAX_MANIFEST_BYTES = 128 * 1024;
const MAX_ASSET_BYTES = 2_000_000;
const MAX_MANIFEST_ENTRIES = 20;
const MAX_TRUSTED_REVIEWERS = 128;
const MAX_REVIEWER_TRUST_BYTES = 64 * 1024;
const MAX_REVIEW_AGE_SECONDS = 180 * 24 * 60 * 60;
const MAX_REVIEW_FUTURE_SKEW_SECONDS = 5 * 60;
const PRACTICE_POLICY_ID = 'founder-attested-nongraded-ai-practice-v1';
const PRACTICE_BATCH_SCHEMA_VERSION = 1;
const REVIEW_ROLES = Object.freeze({
  mapping: 'canonical_mapping', pronunciation: 'mandarin_pronunciation', acoustics: 'audio_acoustics',
  rights: 'rights', source_license: 'source_licensing', voice_consent: 'voice_consent'
});
const MIME_EXTENSION = Object.freeze({
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg',
  'audio/wav': 'wav', 'audio/webm': 'webm'
});
const REVIEW_REQUIREMENTS = Object.freeze({
  mapping: 'accepted', pronunciation: 'accepted', acoustics: 'accepted',
  rights: 'approved', source_license: 'approved', voice_consent: 'approved'
});
const hex = bytes => [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: {
  'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer'
} });

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

export async function canonicalAudioManifestSha256(manifest) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson(manifest)))));
}

function exactKeys(value, expected) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key)));
}

function fromBase64(value, bytes) {
  if (typeof value !== 'string' || value.length > 256 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null;
  try {
    const decoded = Uint8Array.from(atob(value), character => character.charCodeAt(0));
    return decoded.byteLength === bytes ? decoded : null;
  } catch { return null; }
}

function trustedReviewers(binding) {
  if (typeof binding !== 'string' || binding.length < 2 || binding.length > MAX_REVIEWER_TRUST_BYTES) return null;
  let trust;
  try { trust = JSON.parse(binding); } catch { return null; }
  if (!exactKeys(trust, ['schema_version', 'reviewers']) || trust.schema_version !== 1
      || !Array.isArray(trust.reviewers) || trust.reviewers.length < 1 || trust.reviewers.length > MAX_TRUSTED_REVIEWERS) return null;
  const reviewers = new Map();
  const fingerprints = new Set();
  for (const reviewer of trust.reviewers) {
    if (!exactKeys(reviewer, ['reviewer_id', 'public_key', 'roles'])
        || typeof reviewer.reviewer_id !== 'string' || !/^[A-Za-z0-9._:-]{3,96}$/.test(reviewer.reviewer_id)
        || !Array.isArray(reviewer.roles) || reviewer.roles.length < 1
        || reviewer.roles.some(role => !Object.values(REVIEW_ROLES).includes(role))
        || new Set(reviewer.roles).size !== reviewer.roles.length) return null;
    const key = fromBase64(reviewer.public_key, 32);
    if (!key || reviewers.has(reviewer.reviewer_id)) return null;
    const fingerprint = hex(key);
    if (fingerprints.has(fingerprint)) return null;
    fingerprints.add(fingerprint);
    reviewers.set(reviewer.reviewer_id, { key, roles: new Set(reviewer.roles) });
  }
  return reviewers;
}

function reviewManifestPayload(manifest) {
  return {
    schema_version: 2,
    entries: manifest.entries.map(entry => ({
      level: entry.level, word_id: entry.word_id, sha256: entry.sha256, byte_length: entry.byte_length,
      media_type: entry.media_type, language: entry.language, pronunciation_type: entry.pronunciation_type
    }))
  };
}

async function reviewManifestSha256(manifest) {
  const bytes = new TextEncoder().encode(canonicalJson(reviewManifestPayload(manifest)));
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

function reviewSigningMessage({ manifest_sha256, level, word_id, category, status, reviewer_id, reviewed_at, evidence_sha256 }) {
  return canonicalJson({
    contract: 'soy-audio-review/v2', manifest_sha256, level, word_id, category, status,
    reviewer_id, reviewed_at, evidence_sha256
  });
}

async function validReview(value, expectedStatus, category, context, reviewers) {
  if (!exactKeys(value, ['review_schema_version', 'status', 'reviewer_id', 'reviewed_at', 'evidence_sha256', 'signature'])
      || value.review_schema_version !== 2 || value.status !== expectedStatus
      || typeof value.reviewer_id !== 'string' || !/^[A-Za-z0-9._:-]{3,96}$/.test(value.reviewer_id)
      || !Number.isSafeInteger(value.reviewed_at)
      || !/^[a-f0-9]{64}$/.test(value.evidence_sha256 || '')) return false;
  const now = Math.floor(Date.now() / 1000);
  if (value.reviewed_at < now - MAX_REVIEW_AGE_SECONDS || value.reviewed_at > now + MAX_REVIEW_FUTURE_SKEW_SECONDS) return false;
  const reviewer = reviewers.get(value.reviewer_id);
  if (!reviewer || !reviewer.roles.has(REVIEW_ROLES[category])) return false;
  const signature = fromBase64(value.signature, 64);
  if (!signature) return false;
  try {
    const publicKey = await crypto.subtle.importKey('raw', reviewer.key, { name: 'Ed25519' }, false, ['verify']);
    const message = new TextEncoder().encode(reviewSigningMessage({
      manifest_sha256: context.manifestSha256, level: context.level, word_id: context.wordId, category,
      status: value.status, reviewer_id: value.reviewer_id, reviewed_at: value.reviewed_at,
      evidence_sha256: value.evidence_sha256
    }));
    return await crypto.subtle.verify({ name: 'Ed25519' }, publicKey, signature, message);
  } catch { return false; }
}

async function normalizeManifest(manifest, env) {
  if (!exactKeys(manifest, ['schema_version', 'entries']) || manifest.schema_version !== 2
      || !Array.isArray(manifest.entries) || manifest.entries.length < 1 || manifest.entries.length > MAX_MANIFEST_ENTRIES) return null;
  const reviewers = trustedReviewers(env.AUDIO_REVIEWER_TRUST);
  if (!reviewers) return null;
  const manifestSha256 = await reviewManifestSha256(manifest);
  const seen = new Set();
  const entries = [];
  for (const raw of manifest.entries) {
    const keys = ['level', 'word_id', 'sha256', 'byte_length', 'media_type', 'language', 'pronunciation_type', 'acceptance'];
    if (!exactKeys(raw, keys) || !Number.isInteger(raw.level) || raw.level < 1 || raw.level > 4
        || !/^WORD-\d{6}$/.test(raw.word_id || '') || !/^[a-f0-9]{64}$/.test(raw.sha256 || '')
        || !Number.isInteger(raw.byte_length) || raw.byte_length < 1 || raw.byte_length > MAX_ASSET_BYTES
        || !Object.hasOwn(MIME_EXTENSION, raw.media_type) || !['zh', 'cmn'].includes(raw.language)
        || !['lexical', 'contextual'].includes(raw.pronunciation_type)) return null;
    const identity = `${raw.level}:${raw.word_id}`;
    if (seen.has(identity)) return null;
    seen.add(identity);
    if (!exactKeys(raw.acceptance, Object.keys(REVIEW_REQUIREMENTS))) return null;
    for (const [field, status] of Object.entries(REVIEW_REQUIREMENTS)) {
      if (!await validReview(raw.acceptance[field], status, field, { manifestSha256, level: raw.level, wordId: raw.word_id }, reviewers)) return null;
    }
    const acceptance = {
      schema_version: 2, review_manifest_sha256: manifestSha256, level: raw.level, word_id: raw.word_id, sha256: raw.sha256,
      mapping: raw.acceptance.mapping, pronunciation: raw.acceptance.pronunciation,
      acoustics: raw.acceptance.acoustics, rights: raw.acceptance.rights,
      source_license: raw.acceptance.source_license, voice_consent: raw.acceptance.voice_consent
    };
    entries.push({
      level: raw.level, word_id: raw.word_id, content_sha256: raw.sha256,
      byte_length: raw.byte_length, media_type: raw.media_type, language: raw.language,
      pronunciation_type: raw.pronunciation_type,
      storage_key: `slm-audio/v1/${raw.level}/${raw.word_id}/${raw.sha256}.${MIME_EXTENSION[raw.media_type]}`,
      acceptance
    });
  }
  return entries;
}

function parsePracticeReleaseBinding(binding) {
  if (typeof binding !== 'string' || binding.length < 2 || binding.length > 4096) return null;
  try {
    const value = JSON.parse(binding);
    const keys = ['schema_version', 'policy_id', 'founder_attestation_sha256', 'batch_sha256', 'r2_upload_receipt_sha256',
      'corpus_manifest_sha256', 'asset_count', 'canonical_mappings_sha256', 'mapping_rows', 'allowed_use'];
    if (!exactKeys(value, keys) || value.schema_version !== 1 || value.policy_id !== PRACTICE_POLICY_ID
        || !/^[a-f0-9]{64}$/.test(value.founder_attestation_sha256 || '')
        || !/^[a-f0-9]{64}$/.test(value.batch_sha256 || '')
        || !/^[a-f0-9]{64}$/.test(value.r2_upload_receipt_sha256 || '')
        || !/^[a-f0-9]{64}$/.test(value.corpus_manifest_sha256 || '')
        || !/^[a-f0-9]{64}$/.test(value.canonical_mappings_sha256 || '')
        || !Number.isInteger(value.asset_count) || value.asset_count < 1 || value.asset_count > 100
        || !Number.isInteger(value.mapping_rows) || value.mapping_rows < value.asset_count
        || value.allowed_use !== 'non_graded_practice') return null;
    return value;
  } catch { return null; }
}

async function sha256Text(value) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
}

async function normalizePracticeBatch(batchText, suppliedSha256, suppliedReceiptSha256, env) {
  const binding = parsePracticeReleaseBinding(env.AUDIO_PRACTICE_RELEASE);
  if (!binding || suppliedSha256 !== binding.batch_sha256 || !/^[a-f0-9]{64}$/.test(suppliedSha256 || '')
      || suppliedReceiptSha256 !== binding.r2_upload_receipt_sha256
      || await sha256Text(batchText) !== binding.batch_sha256) return null;
  let batch;
  try { batch = JSON.parse(batchText); } catch { return null; }
  if (!batch || typeof batch !== 'object' || Array.isArray(batch) || batch.schema_version !== PRACTICE_BATCH_SCHEMA_VERSION
      || batch.state !== 'prepared_pending_worker_schema_and_private_r2_ingestion'
      || batch.acceptance_scope !== 'non_graded_practice' || batch.pronunciation_verified !== false
      || batch.graded_assessment_use !== false || batch.policy_id !== PRACTICE_POLICY_ID
      || batch.founder_attestation_sha256 !== binding.founder_attestation_sha256
      || batch.corpus_manifest_sha256 !== binding.corpus_manifest_sha256
      || batch.canonical_mappings_sha256 !== binding.canonical_mappings_sha256
      || batch.entry_count !== binding.asset_count || batch.corpus_asset_count !== 5061
      || batch.canonical_mapping_rows !== binding.mapping_rows || !Array.isArray(batch.entries)
      || batch.entries.length !== binding.asset_count) return null;
  const seen = new Set(), entries = [];
  for (const raw of batch.entries) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)
        || !Number.isInteger(raw.level) || raw.level < 1 || raw.level > 4
        || !/^WORD-\d{6}$/.test(raw.word_id || '')
        || !/^[a-f0-9]{64}$/.test(raw.media_sha256 || '')
        || !Number.isInteger(raw.byte_length) || raw.byte_length < 1 || raw.byte_length > MAX_ASSET_BYTES
        || !Object.hasOwn(MIME_EXTENSION, raw.media_type) || raw.acceptance_scope !== 'non_graded_practice'
        || raw.pronunciation_verified !== false || raw.graded_eligible !== false || raw.human_reviewer_record !== null
        || raw.technical_qa !== 'PASS_AFINFO_MP3_24000HZ_MONO'
        || !Array.isArray(raw.acoustic_flags) || raw.acoustic_flags.length !== 0
        || !Number.isInteger(raw.duration_ms) || raw.duration_ms < 1
        || !raw.technical_qa_evidence || raw.technical_qa_evidence.source_manifest_sha256 !== binding.corpus_manifest_sha256
        || raw.technical_qa_evidence.source_status !== 'technical_qa_pass_pending_pronunciation_review'
        || raw.technical_qa_evidence.recorded_result !== raw.technical_qa
        || raw.source_manifest_sha256 !== binding.corpus_manifest_sha256
        || raw.canonical_mappings_sha256 !== binding.canonical_mappings_sha256
        || !raw.canonical_mapping_evidence || raw.canonical_mapping_evidence.word_id !== raw.word_id
        || raw.canonical_mapping_evidence.canonical_mappings_sha256 !== binding.canonical_mappings_sha256
        || raw.existing_status !== 'technical_qa_pass_pending_pronunciation_review') return null;
    const identity = `${raw.level}:${raw.word_id}`;
    if (seen.has(identity)) return null;
    seen.add(identity);
    const extension = MIME_EXTENSION[raw.media_type];
    const storageKey = `slm-audio/v1/${raw.level}/${raw.word_id}/${raw.media_sha256}.${extension}`;
    if (raw.r2_key !== storageKey) return null;
    const acceptance = {
      schema_version: 3, release_scope: 'non_graded_practice', pronunciation_verified: false,
      graded_eligible: false, batch_sha256: binding.batch_sha256,
      r2_upload_receipt_sha256: binding.r2_upload_receipt_sha256,
      founder_attestation_sha256: binding.founder_attestation_sha256,
      corpus_manifest_sha256: binding.corpus_manifest_sha256,
      canonical_mappings_sha256: binding.canonical_mappings_sha256,
      technical_qa: 'PASS_AFINFO_MP3_24000HZ_MONO', level: raw.level, word_id: raw.word_id, sha256: raw.media_sha256
    };
    entries.push({ level: raw.level, word_id: raw.word_id, content_sha256: raw.media_sha256,
      byte_length: raw.byte_length, media_type: raw.media_type, language: 'zh',
      pronunciation_type: 'lexical', storage_key: storageKey, acceptance });
  }
  return { entries, manifestSha256: binding.batch_sha256 };
}

function practiceAcceptanceMatches(stored, submitted, manifestSha256) {
  return stored && stored.schema_version === 3 && stored.release_scope === 'non_graded_practice'
    && stored.pronunciation_verified === false && stored.graded_eligible === false
    && stored.batch_sha256 === submitted.batch_sha256
    && stored.r2_upload_receipt_sha256 === submitted.r2_upload_receipt_sha256
    && stored.manifest_sha256 === manifestSha256
    && stored.level === submitted.level && stored.word_id === submitted.word_id && stored.sha256 === submitted.sha256
    && stored.founder_attestation_sha256 === submitted.founder_attestation_sha256
    && stored.corpus_manifest_sha256 === submitted.corpus_manifest_sha256
    && stored.canonical_mappings_sha256 === submitted.canonical_mappings_sha256
    && stored.technical_qa === submitted.technical_qa;
}

async function readJson(request) {
  const result = await readBoundedJson(request, MAX_MANIFEST_BYTES);
  if (result.tooLarge) return { error: 'request_too_large' };
  return result.value ? { value: result.value } : { error: 'invalid_manifest' };
}

async function membershipStatus(db, entries) {
  const results = [];
  for (const entry of entries) {
    const row = await db.prepare('SELECT 1 AS ok FROM slm_curriculum_memberships WHERE level=? AND word_id=?')
      .bind(entry.level, entry.word_id).first();
    results.push(Boolean(row));
  }
  return results;
}

async function verifyObject(bucket, entry, manifestSha256) {
  if (!bucket) return 'bucket_unavailable';
  let object;
  try { object = await bucket.get(entry.storage_key); } catch { return 'bucket_unavailable'; }
  if (!object) return 'missing';
  if (!Number.isSafeInteger(Number(object.size)) || Number(object.size) !== entry.byte_length
      || Number(object.size) > MAX_ASSET_BYTES) return 'size_mismatch';
  if (object.customMetadata?.sha256 !== entry.content_sha256
      || object.customMetadata?.manifest_sha256 !== manifestSha256) return 'metadata_mismatch';
  try {
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (bytes.byteLength !== entry.byte_length) return 'size_mismatch';
    const actual = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
    return actual === entry.content_sha256 ? 'verified' : 'digest_mismatch';
  } catch { return 'bucket_unavailable'; }
}

async function existingRow(db, entry) {
  return db.prepare('SELECT level,word_id,storage_key,content_sha256,byte_length,media_type,language,pronunciation_type,status,verified_at,acceptance_json,release_scope,pronunciation_verified FROM slm_audio_assets WHERE level=? AND word_id=?')
    .bind(entry.level, entry.word_id).first();
}

function sameEntry(row, entry, manifestSha256) {
  if (!row) return false;
  let acceptance;
  try { acceptance = JSON.parse(row.acceptance_json); } catch { return false; }
  if (entry.acceptance.schema_version === 3) {
    return row.storage_key === entry.storage_key && row.content_sha256 === entry.content_sha256
      && Number(row.byte_length) === entry.byte_length && row.media_type === entry.media_type
      && row.language === entry.language && row.pronunciation_type === entry.pronunciation_type
      && row.release_scope === 'non_graded_practice' && Number(row.pronunciation_verified) === 0
      && practiceAcceptanceMatches(acceptance, entry.acceptance, manifestSha256);
  }
  const categories = Object.keys(REVIEW_REQUIREMENTS);
  const reviewMatches = categories.every(category => {
    const stored = acceptance?.[category];
    const submitted = entry.acceptance[category];
    return exactKeys(stored, ['review_schema_version', 'status', 'reviewer_id', 'reviewed_at', 'evidence_sha256', 'signature'])
      && stored.review_schema_version === submitted.review_schema_version
      && stored.status === submitted.status && stored.reviewer_id === submitted.reviewer_id
      && stored.reviewed_at === submitted.reviewed_at && stored.evidence_sha256 === submitted.evidence_sha256
      && stored.signature === submitted.signature;
  });
  return row.storage_key === entry.storage_key && row.content_sha256 === entry.content_sha256
    && Number(row.byte_length) === entry.byte_length && row.media_type === entry.media_type
    && row.language === entry.language && row.pronunciation_type === entry.pronunciation_type
    && row.release_scope === 'graded' && Number(row.pronunciation_verified) === 1
    && acceptance?.schema_version === 2 && acceptance?.level === entry.level
    && acceptance?.word_id === entry.word_id && acceptance?.sha256 === entry.content_sha256
    && acceptance?.review_manifest_sha256 === entry.acceptance.review_manifest_sha256
    && acceptance?.manifest_sha256 === manifestSha256
    && reviewMatches;
}

function storedAcceptance(entry, manifestSha256) {
  return JSON.stringify({ ...entry.acceptance, manifest_sha256: manifestSha256 });
}

async function inspectManifest(db, bucket, entries, manifestSha256) {
  const memberships = await membershipStatus(db, entries);
  const rows = [];
  const objects = [];
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    const row = await existingRow(db, entry);
    rows.push(row);
    objects.push(await verifyObject(bucket, entry, manifestSha256));
    if (row && !sameEntry(row, entry, manifestSha256)) memberships[index] = false;
  }
  return { memberships, rows, objects };
}

function summarizeInspection(inspected) {
  return {
    curriculum_matches: inspected.memberships.filter(Boolean).length,
    existing_exact: inspected.rows.filter(Boolean).length,
    objects_verified: inspected.objects.filter(value => value === 'verified').length,
    objects_missing: inspected.objects.filter(value => value === 'missing').length,
    objects_invalid: inspected.objects.filter(value => !['verified', 'missing'].includes(value)).length
  };
}

async function registerManifest(env, current, entries, manifestSha256, repeated) {
  if (repeated.action !== 'register' || repeated.manifest_sha256 !== manifestSha256
      || repeated.confirmation !== `REGISTER AUDIO MANIFEST ${manifestSha256}`) return reply({ error: 'manifest_confirmation_required' }, 422);
  const inspected = await inspectManifest(env.DB, audioBucket(env), entries, manifestSha256);
  if (inspected.memberships.some(value => !value)) return reply({ error: 'manifest_conflict' }, 409);
  if (inspected.rows.some((row, index) => row && !sameEntry(row, entries[index], manifestSha256))) return reply({ error: 'manifest_conflict' }, 409);
  const at = Math.floor(Date.now() / 1000);
  const statements = entries.filter((entry, index) => !inspected.rows[index]).map(entry => env.DB.prepare(`INSERT INTO slm_audio_assets
    (level,word_id,storage_key,content_sha256,byte_length,media_type,language,pronunciation_type,status,verified_at,created_at,acceptance_json,release_scope,pronunciation_verified)
    VALUES(?,?,?,?,?,?,?,?,'draft',NULL,?,?,?,?) ON CONFLICT(level,word_id) DO NOTHING`)
    .bind(entry.level, entry.word_id, entry.storage_key, entry.content_sha256, entry.byte_length, entry.media_type,
      entry.language, entry.pronunciation_type, at, storedAcceptance(entry, manifestSha256),
      entry.acceptance.release_scope || 'graded', entry.acceptance.pronunciation_verified === false ? 0 : 1));
  if (statements.length) await env.DB.batch(statements);
  for (const entry of entries) {
    const row = await existingRow(env.DB, entry);
    if (!sameEntry(row, entry, manifestSha256) || row.status !== 'draft') return reply({ error: 'manifest_conflict' }, 409);
  }
  await env.DB.prepare('INSERT INTO admin_audit_events(admin_id,event,created_at,metadata_json) VALUES(?,?,?,?)')
    .bind(current.id, 'audio_manifest_registered', at, JSON.stringify({ manifest_sha256: manifestSha256, entry_count: entries.length })).run();
  return reply({ ok: true, action: 'register', manifest_sha256: manifestSha256, entry_count: entries.length, status: 'draft' }, 201);
}

async function dryRunManifest(env, manifest, entries, manifestSha256) {
  const inspected = await inspectManifest(env.DB, audioBucket(env), entries, manifestSha256);
  const summary = summarizeInspection(inspected);
  const conflicts = inspected.rows.filter((row, index) => row && !sameEntry(row, entries[index], manifestSha256)).length;
  return reply({ ok: true, action: 'dry_run', manifest_sha256: manifestSha256, entry_count: entries.length,
    ...summary, conflicts, ready_to_register: summary.curriculum_matches === entries.length && conflicts === 0,
    ready_to_publish: summary.curriculum_matches === entries.length && conflicts === 0 && summary.objects_verified === entries.length });
}

async function publishManifest(env, current, entries, manifestSha256, confirmationBody) {
  if (confirmationBody.action !== 'publish' || confirmationBody.manifest_sha256 !== manifestSha256
      || confirmationBody.confirmation !== `PUBLISH AUDIO MANIFEST ${manifestSha256}`) return reply({ error: 'publish_confirmation_required' }, 422);
  const inspected = await inspectManifest(env.DB, audioBucket(env), entries, manifestSha256);
  if (inspected.memberships.some(value => !value) || inspected.rows.some((row, index) => !row || !sameEntry(row, entries[index], manifestSha256))) return reply({ error: 'manifest_conflict' }, 409);
  if (inspected.objects.some(value => value !== 'verified')) return reply({ error: 'audio_asset_integrity_failed', objects_missing: inspected.objects.filter(value => value === 'missing').length }, 409);
  if (inspected.rows.some(row => !['draft', 'published'].includes(row.status))) return reply({ error: 'manifest_conflict' }, 409);
  const at = Math.floor(Date.now() / 1000);
  const tupleSql = entries.map(() => '(?,?)').join(',');
  const tupleBindings = entries.flatMap(entry => [entry.level, entry.word_id]);
  const releaseScope = entries[0]?.acceptance.release_scope || 'graded';
  if (entries.some(entry => (entry.acceptance.release_scope || 'graded') !== releaseScope)) return reply({ error: 'manifest_conflict' }, 409);
  const pronunciationVerified = releaseScope === 'graded' ? 1 : 0;
  const expectedChanged = inspected.rows.filter(row => row.status === 'draft').length;
  const guardId = crypto.randomUUID();
  const update = env.DB.prepare(`UPDATE slm_audio_assets SET status='published',verified_at=?,release_scope=?,pronunciation_verified=?
    WHERE status='draft' AND json_extract(acceptance_json,'$.manifest_sha256')=?
      AND (level,word_id) IN (${tupleSql})
      AND (SELECT COUNT(*) FROM slm_audio_assets WHERE json_extract(acceptance_json,'$.manifest_sha256')=?)=?`)
    .bind(at, releaseScope, pronunciationVerified, manifestSha256, ...tupleBindings, manifestSha256, entries.length);
  const assertFullBatch = env.DB.prepare(`INSERT INTO slm_audio_publish_guard(guard_id,assertion)
    VALUES(?,CASE WHEN changes()=? THEN 1 ELSE 0 END)`).bind(guardId, expectedChanged);
  const audit = env.DB.prepare(`INSERT INTO admin_audit_events(admin_id,event,created_at,metadata_json)
    SELECT ?,'audio_manifest_published',?,? WHERE ? > 0`).bind(current.id, at,
      JSON.stringify({ manifest_sha256: manifestSha256, entry_count: entries.length }), expectedChanged);
  let writes;
  try {
    writes = await env.DB.batch([
      update,
      assertFullBatch,
      audit,
      env.DB.prepare('DELETE FROM slm_audio_publish_guard WHERE guard_id=?').bind(guardId)
    ]);
  } catch { return reply({ error: 'manifest_conflict' }, 409); }
  const changed = Number(writes[0]?.meta?.changes || 0);
  if (changed !== expectedChanged) return reply({ error: 'manifest_conflict' }, 409);
  const publishedRows = await Promise.all(entries.map(entry => existingRow(env.DB, entry)));
  if (publishedRows.some(row => row?.status !== 'published' || !Number(row.verified_at))) return reply({ error: 'manifest_conflict' }, 409);
  return reply({ ok: true, action: 'publish', manifest_sha256: manifestSha256, entry_count: entries.length, status: 'published' }, 200);
}

async function manifestControl(request, env, url, current) {
  const publishMatch = url.pathname.match(/^\/api\/v1\/admin\/audio\/manifests\/([a-f0-9]{64})\/publish$/);
  if (publishMatch) {
    if (request.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
    const body = await readJson(request);
    if (body.error) return reply({ error: body.error }, body.error === 'request_too_large' ? 413 : 400);
    const parsed = body.value;
    if (!parsed || !parsed.manifest || parsed.manifest_sha256 !== publishMatch[1]) return reply({ error: 'invalid_manifest' }, 422);
    const actualSha = await canonicalAudioManifestSha256(parsed.manifest);
    if (actualSha !== parsed.manifest_sha256) return reply({ error: 'manifest_digest_mismatch' }, 422);
    const entries = await normalizeManifest(parsed.manifest, env);
    if (!entries) return reply({ error: 'invalid_manifest' }, 422);
    return publishManifest(env, current, entries, actualSha, parsed);
  }
  if (url.pathname !== '/api/v1/admin/audio/manifests') return null;
  if (request.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
  const body = await readJson(request);
  if (body.error) return reply({ error: body.error }, body.error === 'request_too_large' ? 413 : 400);
  const parsed = body.value;
  if (!parsed) return reply({ error: 'invalid_manifest' }, 422);
  if (!parsed || !parsed.manifest || !['dry_run', 'register'].includes(parsed.action)) return reply({ error: 'invalid_manifest' }, 422);
  const manifestSha256 = await canonicalAudioManifestSha256(parsed.manifest);
  if (parsed.manifest_sha256 && parsed.manifest_sha256 !== manifestSha256) return reply({ error: 'manifest_digest_mismatch' }, 422);
  const entries = await normalizeManifest(parsed.manifest, env);
  if (!entries) return reply({ error: 'invalid_manifest' }, 422);
  if (parsed.action === 'dry_run') return dryRunManifest(env, parsed.manifest, entries, manifestSha256);
  if (parsed.manifest_sha256 !== manifestSha256) return reply({ error: 'manifest_digest_mismatch' }, 422);
  return registerManifest(env, current, entries, manifestSha256, parsed);
}

async function practiceBatchControl(request, env, url, current) {
  if (!parsePracticeReleaseBinding(env.AUDIO_PRACTICE_RELEASE)) return reply({ error: 'practice_release_unavailable' }, 404);
  const publishMatch = url.pathname.match(/^\/api\/v1\/admin\/audio\/manifests\/practice-batches\/([a-f0-9]{64})\/publish$/);
  const isCollection = url.pathname === '/api/v1/admin/audio/manifests/practice-batches';
  if (!isCollection && !publishMatch) return null;
  if (request.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
  const body = await readJson(request);
  if (body.error) return reply({ error: body.error }, body.error === 'request_too_large' ? 413 : 400);
  const parsed = body.value;
  if (!parsed || typeof parsed.batch_json !== 'string' || parsed.batch_json.length > MAX_MANIFEST_BYTES
      || (publishMatch && parsed.batch_sha256 !== publishMatch[1])) return reply({ error: 'invalid_manifest' }, 422);
  const normalized = await normalizePracticeBatch(parsed.batch_json, parsed.batch_sha256, parsed.r2_upload_receipt_sha256, env);
  if (!normalized) return reply({ error: 'practice_batch_binding_invalid' }, 422);
  if (publishMatch) return publishManifest(env, current, normalized.entries, normalized.manifestSha256, {
    action: 'publish', manifest_sha256: normalized.manifestSha256, confirmation: parsed.confirmation
  });
  if (parsed.action === 'dry_run') return dryRunManifest(env, null, normalized.entries, normalized.manifestSha256);
  if (parsed.action !== 'register') return reply({ error: 'invalid_manifest' }, 422);
  return registerManifest(env, current, normalized.entries, normalized.manifestSha256, {
    action: 'register', manifest_sha256: normalized.manifestSha256, confirmation: parsed.confirmation
  });
}

const audioBucket = env => env.AUDIO || env.SLM_AUDIO_BUCKET;

async function readAssetBytes(request, maxBytes) {
  const declared = request.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
    try { await request.body?.cancel(); } catch {}
    return { error: 'asset_too_large' };
  }
  if (!request.body) return { error: 'invalid_asset' };
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        try { await reader.cancel(); } catch {}
        return { error: 'asset_too_large' };
      }
      chunks.push(value);
    }
  } catch {
    try { await reader.cancel(); } catch {}
    return { error: 'invalid_asset' };
  }
  if (declared !== null && Number(declared) !== length) return { error: 'asset_size_mismatch' };
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { bytes };
}

async function uploadAsset(request, env, url) {
  const match = url.pathname.match(/^\/api\/v1\/admin\/audio\/manifests\/([a-f0-9]{64})\/assets\/([1-4])\/(WORD-\d{6})$/);
  if (!match || request.method !== 'PUT') return reply({ error: 'not_found' }, 404);
  const [, manifestSha256, levelText, wordId] = match;
  const level = Number(levelText);
  const row = await env.DB.prepare('SELECT * FROM slm_audio_assets WHERE level=? AND word_id=?').bind(level, wordId).first();
  if (!row || row.status !== 'draft') return reply({ error: 'manifest_asset_unavailable' }, 404);
  let acceptance;
  try { acceptance = JSON.parse(row.acceptance_json); } catch { return reply({ error: 'manifest_asset_unavailable' }, 404); }
  const bucket = audioBucket(env);
  if (acceptance.manifest_sha256 !== manifestSha256 || !bucket) return reply({ error: 'manifest_asset_unavailable' }, 404);
  if (request.headers.get('content-type') !== row.media_type) return reply({ error: 'invalid_asset_media_type' }, 422);
  const read = await readAssetBytes(request, MAX_ASSET_BYTES);
  if (read.error) return reply({ error: read.error }, read.error === 'asset_too_large' ? 413 : 400);
  const bytes = read.bytes;
  if (bytes.byteLength !== Number(row.byte_length)) return reply({ error: 'asset_size_mismatch' }, 422);
  const sha256 = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  if (sha256 !== row.content_sha256) return reply({ error: 'asset_digest_mismatch' }, 422);
  const key = row.storage_key;
  try {
    const existing = await bucket.get(key);
    if (existing) {
      if (Number(existing.size) !== bytes.byteLength) return reply({ error: 'asset_key_conflict' }, 409);
      const current = new Uint8Array(await existing.arrayBuffer());
      const currentSha = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', current)));
      if (currentSha !== sha256) return reply({ error: 'asset_key_conflict' }, 409);
      if (existing.customMetadata?.sha256 === sha256 && existing.customMetadata?.manifest_sha256 === manifestSha256) {
        return reply({ ok: true, uploaded: false, metadata_repaired: false, level, word_id: wordId, sha256 }, 200);
      }
      await bucket.put(key, bytes, { httpMetadata: { contentType: row.media_type }, customMetadata: { sha256, manifest_sha256: manifestSha256 } });
      return reply({ ok: true, uploaded: false, metadata_repaired: true, level, word_id: wordId, sha256 }, 200);
    }
    await bucket.put(key, bytes, { httpMetadata: { contentType: row.media_type }, customMetadata: { sha256, manifest_sha256: manifestSha256 } });
  } catch { return reply({ error: 'audio_bucket_unavailable' }, 503); }
  return reply({ ok: true, uploaded: true, level, word_id: wordId, sha256 }, 201);
}

export async function handleAudioManifestAdmin(request, env, url, current) {
  if (url.pathname === '/api/v1/admin/audio/manifests/practice-batches'
      || /^\/api\/v1\/admin\/audio\/manifests\/practice-batches\/[a-f0-9]{64}\/publish$/.test(url.pathname)) {
    return practiceBatchControl(request, env, url, current);
  }
  if (/^\/api\/v1\/admin\/audio\/manifests\/[a-f0-9]{64}\/publish$/.test(url.pathname)) return manifestControl(request, env, url, current);
  if (url.pathname.startsWith('/api/v1/admin/audio/manifests/')) return uploadAsset(request, env, url);
  if (url.pathname === '/api/v1/admin/audio/manifests') return manifestControl(request, env, url, current);
  return null;
}
