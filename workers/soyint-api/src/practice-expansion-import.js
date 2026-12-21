import { PRIVATE_PINS } from './release-private-data.js';
import { CANONICAL_AUDIO_WORD_ID } from './canonical-audio-word-id.js';
import { readBoundedJson } from './request-body.js';

const MAX_BYTES = 512 * 1024;
const MAX_ENTRIES = 100;
const POLICY_ID = 'founder-attested-nongraded-ai-practice-v1';
const MIME = 'audio/mpeg';
const EXPANSION_INDEX_SHA256 = PRIVATE_PINS[0];
const hex = bytes => [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha256 = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes));
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});

function equalConstantTime(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || !left.length || left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

export function practiceExpansionTokenValid(request, env) {
  const token = String(env.AUDIO_PRACTICE_EXPANSION_IMPORT_TOKEN || '');
  return token.length >= 32 && equalConstantTime(request.headers.get('authorization') || '', 'Bearer ' + token);
}

export async function parsePinnedIndex(indexText, expectedSha = EXPANSION_INDEX_SHA256) {
  try {
    if (await sha256(new TextEncoder().encode(indexText)) !== expectedSha) return null;
    const index = JSON.parse(indexText);
    if (index.schema_version !== 1 || index.eligible_non_graded_practice_count !== 2017
        || index.held_count !== 3024 || !Array.isArray(index.eligible_batches) || index.eligible_batches.length !== 21) return null;
    const hashes = new Set();
    let count = 0;
    const batches = index.eligible_batches.map(batch => {
      if (!/^[a-f0-9]{64}$/.test(batch.sha256 || '') || !Number.isInteger(batch.entries)
          || batch.entries < 1 || batch.entries > MAX_ENTRIES || !Number.isInteger(batch.total_bytes)
          || batch.total_bytes < 1 || hashes.has(batch.sha256)) return null;
      hashes.add(batch.sha256);
      count += batch.entries;
      return { batch_id: batch.batch_id, sha256: batch.sha256, entries: batch.entries, total_bytes: batch.total_bytes };
    });
    if (batches.some(batch => !batch) || count !== 2017) return null;
    return { index_sha256: expectedSha, batches };
  } catch { return null; }
}

export function normalizeExpansionBatch(batch, pin, release) {
  if (!batch || batch.schema_version !== 1 || batch.state !== 'prepared_pending_worker_schema_and_private_r2_ingestion'
      || batch.batch_id !== pin.batch_id || batch.policy_id !== POLICY_ID
      || batch.acceptance_scope !== 'non_graded_practice' || batch.pronunciation_verified !== false
      || batch.graded_assessment_use !== false || batch.entry_count !== pin.entries
      || batch.corpus_asset_count !== 5061 || batch.canonical_mapping_rows !== release.mapping_rows
      || batch.founder_attestation_sha256 !== release.founder_attestation_sha256
      || batch.corpus_manifest_sha256 !== release.corpus_manifest_sha256
      || batch.canonical_mappings_sha256 !== release.canonical_mappings_sha256
      || !Array.isArray(batch.entries) || batch.entries.length !== pin.entries) return null;
  const seen = new Set();
  let totalBytes = 0;
  const rows = [];
  for (const item of batch.entries) {
    const identity = item && item.level + ':' + item.word_id;
    if (!item || !Number.isInteger(item.level) || item.level < 1 || item.level > 4
        || !CANONICAL_AUDIO_WORD_ID.test(item.word_id || '') || !/^[a-f0-9]{64}$/.test(item.media_sha256 || '')
        || !Number.isSafeInteger(item.byte_length) || item.byte_length < 1 || item.byte_length > 2_000_000
        || item.media_type !== MIME || item.acceptance_scope !== 'non_graded_practice'
        || item.pronunciation_verified !== false || item.graded_eligible !== false
        || item.human_reviewer_record !== null || item.technical_qa !== 'PASS_AFINFO_MP3_24000HZ_MONO'
        || !Array.isArray(item.acoustic_flags) || item.acoustic_flags.length !== 0
        || item.existing_status !== 'technical_qa_pass_pending_pronunciation_review'
        || item.source_manifest_sha256 !== release.corpus_manifest_sha256
        || item.canonical_mappings_sha256 !== release.canonical_mappings_sha256
        || item.technical_qa_evidence?.source_manifest_sha256 !== release.corpus_manifest_sha256
        || item.technical_qa_evidence?.recorded_result !== item.technical_qa
        || item.technical_qa_evidence?.source_status !== item.existing_status
        || item.canonical_mapping_evidence?.word_id !== item.word_id
        || item.canonical_mapping_evidence?.canonical_mappings_sha256 !== release.canonical_mappings_sha256
        || seen.has(identity)) return null;
    const key = 'slm-audio/v1/' + item.level + '/' + item.word_id + '/' + item.media_sha256 + '.mp3';
    if (item.r2_key !== key) return null;
    seen.add(identity);
    totalBytes += item.byte_length;
    rows.push({
      level: item.level, word_id: item.word_id, storage_key: key, content_sha256: item.media_sha256,
      byte_length: item.byte_length, media_type: MIME, language: 'zh', pronunciation_type: 'lexical'
    });
  }
  if (totalBytes !== pin.total_bytes) return null;
  return rows;
}

function storedRowMatches(row, entry, batchSha, indexSha, receiptSha, release) {
  if (!row || row.storage_key !== entry.storage_key || row.content_sha256 !== entry.content_sha256
      || Number(row.byte_length) !== entry.byte_length || row.media_type !== MIME || row.language !== 'zh'
      || row.pronunciation_type !== 'lexical' || row.status !== 'published'
      || row.release_scope !== 'non_graded_practice' || Number(row.pronunciation_verified) !== 0) return false;
  try {
    const a = JSON.parse(row.acceptance_json);
    return a.schema_version === 3 && a.batch_sha256 === batchSha && a.manifest_sha256 === batchSha
      && a.expansion_index_sha256 === indexSha && a.r2_upload_receipt_sha256 === receiptSha
      && a.founder_attestation_sha256 === release.founder_attestation_sha256
      && a.corpus_manifest_sha256 === release.corpus_manifest_sha256
      && a.canonical_mappings_sha256 === release.canonical_mappings_sha256
      && a.sha256 === entry.content_sha256 && a.level === entry.level && a.word_id === entry.word_id
      && a.pronunciation_verified === false && a.graded_eligible === false;
  } catch { return false; }
}

export async function verifyAndStamp(bucket, entry, batchSha, indexSha) {
  const source = await bucket.get('corpus/v1/sha256/' + entry.content_sha256 + '.mp3');
  if (!source || Number(source.size) !== entry.byte_length) throw new Error('source_size_mismatch');
  const sourceBytes = new Uint8Array(await source.arrayBuffer());
  if (await sha256(sourceBytes) !== entry.content_sha256) throw new Error('source_digest_mismatch');
  const target = await bucket.get(entry.storage_key);
  if (target) {
    if (Number(target.size) !== entry.byte_length) throw new Error('target_size_conflict');
    const targetBytes = new Uint8Array(await target.arrayBuffer());
    if (await sha256(targetBytes) !== entry.content_sha256) throw new Error('target_digest_conflict');
    if (target.customMetadata?.sha256 === entry.content_sha256
        && target.customMetadata?.manifest_sha256 === batchSha
        && target.customMetadata?.expansion_index_sha256 === indexSha) return false;
  }
  await bucket.put(entry.storage_key, sourceBytes, { httpMetadata: { contentType: MIME }, customMetadata: {
    sha256: entry.content_sha256, manifest_sha256: batchSha, expansion_index_sha256: indexSha
  } });
  const stamped = await bucket.head(entry.storage_key);
  if (!stamped || Number(stamped.size) !== entry.byte_length
      || stamped.customMetadata?.sha256 !== entry.content_sha256
      || stamped.customMetadata?.manifest_sha256 !== batchSha
      || stamped.customMetadata?.expansion_index_sha256 !== indexSha) throw new Error('target_metadata_mismatch');
  return true;
}

// One indexed D1 statement replaces two round trips per entry. The request is
// already bounded to 100 pinned entries, and each join is on the existing
// curriculum/audio composite keys.
export async function loadPriorRows(db, entries) {
  const requested = JSON.stringify(entries.map(({ level, word_id }) => ({ level, word_id })));
  const result = await db.prepare(`
    WITH requested AS (
      SELECT CAST(json_extract(value, '$.level') AS INTEGER) AS level,
             json_extract(value, '$.word_id') AS word_id
      FROM json_each(?)
    )
    SELECT requested.level, requested.word_id,
      CASE WHEN membership.word_id IS NULL THEN 0 ELSE 1 END AS membership_found,
      asset.storage_key, asset.content_sha256, asset.byte_length, asset.media_type,
      asset.language, asset.pronunciation_type, asset.status, asset.acceptance_json,
      asset.release_scope, asset.pronunciation_verified
    FROM requested
    LEFT JOIN slm_curriculum_memberships AS membership
      ON membership.level = requested.level AND membership.word_id = requested.word_id
    LEFT JOIN slm_audio_assets AS asset
      ON asset.level = requested.level AND asset.word_id = requested.word_id
  `).bind(requested).all();
  if (!result?.success || !Array.isArray(result.results) || result.results.length !== entries.length) {
    throw new Error('indexed_lookup_failed');
  }
  const byIdentity = new Map(result.results.map(row => [row.level + ':' + row.word_id, row]));
  return entries.map(entry => {
    const row = byIdentity.get(entry.level + ':' + entry.word_id);
    if (!row || Number(row.membership_found) !== 1) throw new Error('curriculum_membership_missing');
    return row.storage_key == null ? null : row;
  });
}

export async function handlePracticeExpansionImport(request, env) {
  if (env.AUDIO_PRACTICE_EXPANSION_IMPORT_ENABLED !== 'true') return json({ error: 'disabled' }, 404);
  if (String(env.AUDIO_PRACTICE_EXPANSION_IMPORT_TOKEN || '').length < 32) return json({ error: 'infrastructure_token_unavailable' }, 503);
  if (!practiceExpansionTokenValid(request, env)) return json({ error: 'unauthorized' }, 401);
  if (request.method !== 'POST' || request.headers.get('content-type')?.split(';')[0] !== 'application/json') return json({ error: 'invalid_request' }, 400);
  if (!env.DB || !env.AUDIO) return json({ error: 'bindings_unavailable' }, 503);
  let release, pins;
  try {
    release = JSON.parse(env.AUDIO_PRACTICE_RELEASE || '');
  } catch { return json({ error: 'release_binding_invalid' }, 503); }
  const bodyResult = await readBoundedJson(request, MAX_BYTES + 40 * 1024);
  if (bodyResult.tooLarge) return json({ error: 'request_too_large' }, 413);
  const body = bodyResult.value;
  if (typeof body?.index_json !== 'string' || new TextEncoder().encode(body.index_json).byteLength > 32 * 1024) return json({ error: 'index_invalid' }, 422);
  pins = await parsePinnedIndex(body.index_json);
  if (!pins || release?.founder_attestation_sha256 !== PRIVATE_PINS[24]
      || !release.corpus_manifest_sha256 || !release.canonical_mappings_sha256 || !release.mapping_rows) return json({ error: 'release_binding_invalid' }, 503);
  if (typeof body.batch_json !== 'string' || new TextEncoder().encode(body.batch_json).byteLength > MAX_BYTES) return json({ error: 'batch_invalid' }, 413);
  const batchBytes = new TextEncoder().encode(body.batch_json);
  const batchSha = await sha256(batchBytes);
  const pin = pins.batches.find(value => value.sha256 === batchSha);
  if (!pin || body.batch_sha256 !== batchSha) return json({ error: 'batch_not_pinned' }, 422);
  let batch;
  try { batch = JSON.parse(body.batch_json); } catch { return json({ error: 'batch_invalid' }, 400); }
  const entries = normalizeExpansionBatch(batch, pin, release);
  if (!entries) return json({ error: 'batch_contract_invalid' }, 422);
  try {
    let stampedCount = 0;
    for (const entry of entries) if (await verifyAndStamp(env.AUDIO, entry, batchSha, pins.index_sha256)) stampedCount++;
    const receipt = {
      schema_version: 1, batch_sha256: batchSha, expansion_index_sha256: pins.index_sha256,
      entry_count: entries.length, total_bytes: pin.total_bytes,
      objects: entries.map(entry => ({ level: entry.level, word_id: entry.word_id, sha256: entry.content_sha256, bytes: entry.byte_length }))
    };
    const receiptText = JSON.stringify(receipt);
    const receiptSha = await sha256(new TextEncoder().encode(receiptText));
    const receiptKey = 'private-ops/audio-expansion-receipts/' + batchSha + '.json';
    const existingReceipt = await env.AUDIO.get(receiptKey);
    if (existingReceipt && (existingReceipt.customMetadata?.sha256 !== receiptSha
        || new TextDecoder().decode(await existingReceipt.arrayBuffer()) !== receiptText)) return json({ error: 'receipt_conflict' }, 409);
    if (!existingReceipt) await env.AUDIO.put(receiptKey, receiptText, {
      httpMetadata: { contentType: 'application/json' }, customMetadata: { sha256: receiptSha, batch_sha256: batchSha }
    });
    const prior = await loadPriorRows(env.DB, entries);
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      const row = prior[index];
      if (row && !storedRowMatches(row, entry, batchSha, pins.index_sha256, receiptSha, release)) return json({ error: 'asset_conflict' }, 409);
    }
    const at = Math.floor(Date.now() / 1000);
    const writes = entries.filter((_, i) => !prior[i]).map(entry => {
      const acceptance = JSON.stringify({
        schema_version: 3, release_scope: 'non_graded_practice', pronunciation_verified: false, graded_eligible: false,
        batch_sha256: batchSha, manifest_sha256: batchSha, expansion_index_sha256: pins.index_sha256,
        r2_upload_receipt_sha256: receiptSha, founder_attestation_sha256: release.founder_attestation_sha256,
        corpus_manifest_sha256: release.corpus_manifest_sha256, canonical_mappings_sha256: release.canonical_mappings_sha256,
        technical_qa: 'PASS_AFINFO_MP3_24000HZ_MONO', level: entry.level, word_id: entry.word_id, sha256: entry.content_sha256
      });
      return env.DB.prepare('INSERT INTO slm_audio_assets(level,word_id,storage_key,content_sha256,byte_length,media_type,language,pronunciation_type,status,verified_at,created_at,acceptance_json,release_scope,pronunciation_verified) VALUES(?,?,?,?,?,?,?,? ,\'published\',?,?,?, ?,0)')
        .bind(entry.level,entry.word_id,entry.storage_key,entry.content_sha256,entry.byte_length,entry.media_type,entry.language,entry.pronunciation_type,at,at,acceptance,'non_graded_practice');
    });
    const batchAudit = env.DB.prepare('INSERT INTO slm_audio_expansion_import_audit(batch_sha256,index_sha256,entry_count,total_bytes,r2_receipt_sha256,admin_actor,completed_at) VALUES(?,?,?,?,?,NULL,?) ON CONFLICT(batch_sha256) DO NOTHING')
      .bind(batchSha,pins.index_sha256,entries.length,pin.total_bytes,receiptSha,at);
    for (let offset = 0; offset < writes.length; offset += 25) {
      const chunk = writes.slice(offset, offset + 25);
      const result = await env.DB.batch(chunk);
      if (result.reduce((sum, item) => sum + Number(item?.meta?.changes || 0), 0) !== chunk.length) {
        return json({ error: 'd1_conflict_retryable' }, 409);
      }
    }
    await batchAudit.run();
    return json({ ok: true, batch_id: batch.batch_id, batch_sha256: batchSha, entry_count: entries.length,
      rows_inserted: writes.length, already_present: entries.length - writes.length, r2_metadata_stamped: stampedCount,
      r2_receipt_sha256: receiptSha, release_scope: 'non_graded_practice', pronunciation_verified: false, graded_eligible: false });
  } catch { return json({ error: 'infrastructure_import_failed' }, 409); }
}
