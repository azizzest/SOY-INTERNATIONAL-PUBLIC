import { PRIVATE_PINS } from '../src/release-private-data.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { handleAdminApi, adminDigest } from '../src/admin.js';
import { canonicalAudioManifestSha256 } from '../src/admin-audio-manifest.js';
import { serveManifestAudio } from '../src/audio-manifest.js';

const origin = 'https://soyint.test';
const REVIEW_CATEGORIES = Object.freeze({
  mapping: ['accepted', 'canonical_mapping'], pronunciation: ['accepted', 'mandarin_pronunciation'],
  acoustics: ['accepted', 'audio_acoustics'], rights: ['approved', 'rights'],
  source_license: ['approved', 'source_licensing'], voice_consent: ['approved', 'voice_consent']
});
let testTrustPromise;
const canonical = value => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
};
async function testTrust() {
  if (!testTrustPromise) testTrustPromise = (async () => {
    const reviewers = [];
    const signers = new Map();
    for (const [category, [, role]] of Object.entries(REVIEW_CATEGORIES)) {
      const reviewerId = `test-${category}`;
      const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
      reviewers.push({ reviewer_id: reviewerId, public_key: Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64'), roles: [role] });
      signers.set(category, { reviewerId, privateKey: pair.privateKey });
    }
    return { binding: JSON.stringify({ schema_version: 1, reviewers }), reviewers, signers };
  })();
  return testTrustPromise;
}
function reviewPayload({ manifestSha, level, wordId, category, status, reviewerId, reviewedAt, evidenceSha }) {
  return canonical({ contract: 'soy-audio-review/v2', manifest_sha256: manifestSha, level, word_id: wordId,
    category, status, reviewer_id: reviewerId, reviewed_at: reviewedAt, evidence_sha256: evidenceSha });
}
async function reviewManifestSha(manifest) {
  const payload = { schema_version: 2, entries: manifest.entries.map(({ level, word_id, sha256, byte_length, media_type, language, pronunciation_type }) =>
    ({ level, word_id, sha256, byte_length, media_type, language, pronunciation_type })) };
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(payload))))]
    .map(x => x.toString(16).padStart(2, '0')).join('');
}
async function signReview(env, manifestSha, entry, category, reviewedAt, statusOverride, signerCategory = category) {
  const [requiredStatus] = REVIEW_CATEGORIES[category];
  const signer = (await testTrust()).signers.get(signerCategory);
  const evidenceSha = 'a'.repeat(64);
  const status = statusOverride || requiredStatus;
  const message = reviewPayload({ manifestSha, level: entry.level, wordId: entry.word_id, category, status,
    reviewerId: signer.reviewerId, reviewedAt, evidenceSha });
  const signature = await crypto.subtle.sign({ name: 'Ed25519' }, signer.privateKey, new TextEncoder().encode(message));
  return { review_schema_version: 2, status, reviewer_id: signer.reviewerId, reviewed_at: reviewedAt,
    evidence_sha256: evidenceSha, signature: Buffer.from(signature).toString('base64') };
}
class Statement {
  constructor(db, sql, values = []) { this.db = db; this.sql = sql; this.values = values; }
  bind(...values) { this.values = values; return this; }
  first() { return this.db.sqlite.prepare(this.sql).get(...this.values) || null; }
  all() { return { results: this.db.sqlite.prepare(this.sql).all(...this.values) }; }
  run() { const result = this.db.sqlite.prepare(this.sql).run(...this.values); return { meta: { changes: Number(result.changes) } }; }
}
class TestD1 {
  constructor() { this.sqlite = new DatabaseSync(':memory:'); this.sqlite.exec('PRAGMA foreign_keys=ON'); }
  prepare(sql) { return new Statement(this, sql); }
  batch(statements) {
    this.sqlite.exec('BEGIN');
    try { const result = statements.map(statement => statement.run()); this.sqlite.exec('COMMIT'); return result; }
    catch (error) { this.sqlite.exec('ROLLBACK'); throw error; }
  }
  migrate() {
    for (const file of ['0001_initial.sql', '0002_admin_auth.sql', '0017_slm_learning_persistence.sql', '0026_slm_audio_assessments_v2.sql', '0037_audio_release_acceptance.sql', '0038_audio_signed_review_acceptance.sql']) {
      this.sqlite.exec(readFileSync(resolve('migrations', file), 'utf8'));
    }
    this.sqlite.prepare("INSERT INTO slm_vocabulary(word_id,payload_json) VALUES('WORD-000001','{}')").run();
    this.sqlite.prepare("INSERT INTO slm_curriculum_memberships(level,word_id,ordinal) VALUES(1,'WORD-000001',0)").run();
    this.sqlite.prepare(`INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,mfa_enabled,last_totp_counter,active,created_at,updated_at)
      VALUES('founder','founder@example.invalid','x','x','Founder','x',1,-1,1,1,1)`).run();
  }
}
class MockR2 {
  objects = new Map();
  async get(key) {
    const stored = this.objects.get(key);
    if (!stored) return null;
    return { size: stored.bytes.length, customMetadata: stored.customMetadata,
      body: new ReadableStream({ start(controller) { controller.enqueue(stored.bytes.slice()); controller.close(); } }),
      arrayBuffer: async () => stored.bytes.slice().buffer };
  }
  async put(key, bytes, options = {}) {
    this.objects.set(key, { bytes: new Uint8Array(bytes), customMetadata: options.customMetadata || {} });
  }
}
const bindings = async ({ enabled = 'true', bucket = new MockR2() } = {}) => {
  const DB = new TestD1(); DB.migrate();
  const token = 'founder-session-token';
  DB.prepare('INSERT INTO admin_sessions(session_hash,admin_id,csrf_token,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)')
    .bind(await adminDigest(token), 'founder', 'csrf-token', 1, Math.floor(Date.now() / 1000) + 3600, 1).run();
  const trusted = await testTrust();
  return { DB, AUDIO: bucket, AUDIO_REVIEWER_TRUST: trusted.binding, TEST_REVIEW_SIGNERS: trusted.signers, TEST_REVIEWERS: trusted.reviewers,
    WEB_ORIGIN: origin, ADMIN_ORIGIN: 'https://admin.soyint.test', RATE_LIMIT_SECRET: 'test-rate-limit-secret', AUDIO_MANIFEST_INGEST_ENABLED: enabled,
    cookie: `soyint_admin=${token}`, csrf: 'csrf-token' };
};
function request(path, method, body, env, headers = {}) {
  return new Request(`${origin}${path}`, { method, headers: { Origin: origin, Cookie: env.cookie, 'X-CSRF-Token': env.csrf,
    'CF-Connecting-IP': '192.0.2.10', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
const sha256Hex = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
async function practiceBatchFor(env, bytes = new Uint8Array([0x50, 0x52, 0x41, 0x43]), entryCount = 1) {
  const corpusSha = 'c'.repeat(64), mappingsSha = 'd'.repeat(64), attestationSha = 'e'.repeat(64);
  const entryBytes = Array.from({ length: entryCount }, (_, index) => index === 0 ? bytes : new Uint8Array([...bytes, index]));
  const entries = [];
  for (let index = 0; index < entryCount; index++) {
    const wordId = `WORD-${String(index + 1).padStart(6, '0')}`;
    const mediaSha = await sha256Hex(entryBytes[index]);
    if (index > 0) {
      env.DB.prepare('INSERT INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)').bind(wordId, '{}').run();
      env.DB.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal) VALUES(1,?,?)').bind(wordId, index).run();
    }
    entries.push({
      level: 1, word_id: wordId, media_sha256: mediaSha, byte_length: entryBytes[index].length, media_type: 'audio/mpeg',
      duration_ms: 1000, r2_key: `slm-audio/v1/1/${wordId}/${mediaSha}.mp3`,
      acceptance_scope: 'non_graded_practice', pronunciation_verified: false, graded_eligible: false,
      human_reviewer_record: null, acoustic_flags: [], technical_qa: 'PASS_AFINFO_MP3_24000HZ_MONO',
      technical_qa_evidence: { source_manifest_sha256: corpusSha, recorded_result: 'PASS_AFINFO_MP3_24000HZ_MONO', source_status: 'technical_qa_pass_pending_pronunciation_review' },
      source_manifest_sha256: corpusSha, canonical_mappings_sha256: mappingsSha,
      canonical_mapping_evidence: { canonical_mappings_sha256: mappingsSha, word_id: wordId },
      existing_status: 'technical_qa_pass_pending_pronunciation_review'
    });
  }
  const batch = {
    schema_version: 1, state: 'prepared_pending_worker_schema_and_private_r2_ingestion',
    acceptance_scope: 'non_graded_practice', pronunciation_verified: false, graded_assessment_use: false,
    entry_count: entryCount, corpus_asset_count: 5061, canonical_mapping_rows: 5067,
    corpus_manifest_sha256: corpusSha, canonical_mappings_sha256: mappingsSha,
    founder_attestation_sha256: attestationSha, policy_id: 'founder-attested-nongraded-ai-practice-v1', entries
  };
  const batchText = JSON.stringify(batch), batchSha = await sha256Hex(new TextEncoder().encode(batchText));
  env.AUDIO_PRACTICE_RELEASE = JSON.stringify({ schema_version: 1, policy_id: batch.policy_id,
    founder_attestation_sha256: attestationSha, batch_sha256: batchSha, r2_upload_receipt_sha256: 'f'.repeat(64), corpus_manifest_sha256: corpusSha,
    asset_count: entryCount, canonical_mappings_sha256: mappingsSha, mapping_rows: 5067, allowed_use: 'non_graded_practice' });
  return { batch, batchText, batchSha, bytes, entryBytes };
}
async function manifestFor(bytes, env) {
  const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
  const entry = { level: 1, word_id: 'WORD-000001', sha256, byte_length: bytes.length,
    media_type: 'audio/ogg', language: 'zh', pronunciation_type: 'lexical', acceptance: {} };
  const manifest = { schema_version: 2, entries: [entry] };
  const bindingSha = await reviewManifestSha(manifest);
  const reviewedAt = Math.floor(Date.now() / 1000);
  for (const category of Object.keys(REVIEW_CATEGORIES)) entry.acceptance[category] = await signReview(env, bindingSha, entry, category, reviewedAt);
  return manifest;
}
async function assertManifestRejected(env, manifest) {
  const result = await call(env, '/api/v1/admin/audio/manifests', 'POST', { action: 'dry_run', manifest });
  assert.equal(result.response.status, 422);
  assert.equal(result.body.error, 'invalid_manifest');
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM slm_audio_assets').get().n, 0);
  env.DB.sqlite.close();
}
async function call(env, path, method, body, headers = {}) {
  const response = await handleAdminApi(request(path, method, body, env, headers), env, new URL(`${origin}${path}`));
  return { response, body: await response.json() };
}

test('Founder MFA/CSRF gate and default-off flag protect the ingestion route', async () => {
  const disabled = await bindings({ enabled: 'false' });
  const hidden = await call(disabled, '/api/v1/admin/audio/manifests', 'POST', { action: 'dry_run', manifest: { schema_version: 1, entries: [] } });
  assert.equal(hidden.response.status, 404);
  disabled.AUDIO_MANIFEST_INGEST_ENABLED = 'true';
  const noCsrf = await handleAdminApi(new Request(`${origin}/api/v1/admin/audio/manifests`, { method: 'POST', headers: { Origin: origin, Cookie: disabled.cookie, 'CF-Connecting-IP': '192.0.2.10', 'content-type': 'application/json' }, body: '{}' }), disabled, new URL(`${origin}/api/v1/admin/audio/manifests`));
  assert.equal(noCsrf.status, 403);
  disabled.DB.sqlite.close();
});

test('checked-in release configuration pins the practice batch and enables only production practice ingestion and playback', () => {
  for (const file of ['wrangler.toml', 'wrangler.production.toml']) {
    const config = readFileSync(resolve(file), 'utf8');
    assert.match(config, new RegExp(`^AUDIO_MANIFEST_INGEST_ENABLED = "${file.includes('production') ? 'true' : 'false'}"$`, 'm'));
    assert.match(config, new RegExp(`^AUDIO_PRACTICE_PLAYBACK_ENABLED = "${file.includes('production') ? 'true' : 'false'}"$`, 'm'));
    for (const name of ['AUDIO_ENABLED', 'LISTENING_ENABLED', 'SLM_AUDIO_ENABLED', 'SLM_ASSESSMENT_V2_ENABLED']) {
      assert.match(config, new RegExp(`^${name} = "false"$`, 'm'), `${file} ${name}`);
    }
    if (file.includes('production')) assert.match(config, /^FOUR_COMPONENT_EXAMS_ENABLED = "false"$/m);
    const line = config.split('\n').find(value => value.startsWith('AUDIO_PRACTICE_RELEASE = '));
    const binding = JSON.parse(JSON.parse(line.slice(line.indexOf('=') + 1)));
    assert.equal(binding.batch_sha256, PRIVATE_PINS[27]);
    assert.equal(binding.founder_attestation_sha256, PRIVATE_PINS[24]);
    assert.equal(binding.r2_upload_receipt_sha256, PRIVATE_PINS[28]);
    assert.equal(binding.allowed_use, 'non_graded_practice');
  }
});

test('dry-run, register and binary R2 upload are digest-bound and idempotent; publish is explicit', async () => {
  const env = await bindings();
  const audio = new Uint8Array([0xff, 0x00, 0x81, 0x7f]);
  const manifest = await manifestFor(audio, env);
  const manifestSha = await canonicalAudioManifestSha256(manifest);
  const dry = await call(env, '/api/v1/admin/audio/manifests', 'POST', { action: 'dry_run', manifest, manifest_sha256: manifestSha });
  assert.equal(dry.response.status, 200);
  assert.equal(dry.body.ready_to_register, true);
  assert.equal(dry.body.ready_to_publish, false);
  const register = await call(env, '/api/v1/admin/audio/manifests', 'POST', { action: 'register', manifest, manifest_sha256: manifestSha, confirmation: `REGISTER AUDIO MANIFEST ${manifestSha}` });
  assert.equal(register.response.status, 201, JSON.stringify(register.body));
  const repeat = await call(env, '/api/v1/admin/audio/manifests', 'POST', { action: 'register', manifest, manifest_sha256: manifestSha, confirmation: `REGISTER AUDIO MANIFEST ${manifestSha}` });
  assert.equal(repeat.response.status, 201);
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM slm_audio_assets').get().n, 1);
  assert.equal(env.DB.sqlite.prepare('SELECT status FROM slm_audio_assets').get().status, 'draft');

  const uploadPath = `/api/v1/admin/audio/manifests/${manifestSha}/assets/1/WORD-000001`;
  // The actual body is binary and must bypass JSON/text serialization.
  const mismatchedBytes = new Uint8Array([0xff, 0x00, 0x81]);
  const mismatchRequest = new Request(`${origin}${uploadPath}`, { method: 'PUT', headers: { Origin: origin, Cookie: env.cookie, 'X-CSRF-Token': env.csrf,
    'CF-Connecting-IP': '192.0.2.10', 'content-type': 'audio/ogg' }, body: mismatchedBytes });
  const mismatchResponse = await handleAdminApi(mismatchRequest, env, new URL(`${origin}${uploadPath}`));
  assert.equal(mismatchResponse.status, 422);
  assert.equal(env.AUDIO.objects.size, 0);
  const binaryRequest = new Request(`${origin}${uploadPath}`, { method: 'PUT', headers: { Origin: origin, Cookie: env.cookie, 'X-CSRF-Token': env.csrf,
    'CF-Connecting-IP': '192.0.2.10', 'content-type': 'audio/ogg' }, body: audio });
  const binaryResponse = await handleAdminApi(binaryRequest, env, new URL(`${origin}${uploadPath}`));
  assert.equal(binaryResponse.status, 201);
  const key = env.DB.sqlite.prepare('SELECT storage_key FROM slm_audio_assets').get().storage_key;
  assert.deepEqual([...env.AUDIO.objects.get(key).bytes], [...audio]);
  const retryRequest = new Request(`${origin}${uploadPath}`, { method: 'PUT', headers: { Origin: origin, Cookie: env.cookie, 'X-CSRF-Token': env.csrf,
    'CF-Connecting-IP': '192.0.2.10', 'content-type': 'audio/ogg' }, body: audio });
  const retry = await handleAdminApi(retryRequest, env, new URL(`${origin}${uploadPath}`));
  assert.equal(retry.status, 200);

  const publishPath = `/api/v1/admin/audio/manifests/${manifestSha}/publish`;
  const published = await call(env, publishPath, 'POST', { action: 'publish', manifest_sha256: manifestSha, manifest, confirmation: `PUBLISH AUDIO MANIFEST ${manifestSha}` });
  assert.equal(published.response.status, 200, JSON.stringify(published.body));
  assert.equal(env.DB.sqlite.prepare('SELECT status FROM slm_audio_assets').get().status, 'published');
  const replacementBytes = new Uint8Array([1, 2, 3, 4]);
  const replacement = await manifestFor(replacementBytes, env);
  const replacementSha = await canonicalAudioManifestSha256(replacement);
  const conflict = await call(env, '/api/v1/admin/audio/manifests', 'POST', { action: 'register', manifest: replacement, manifest_sha256: replacementSha, confirmation: `REGISTER AUDIO MANIFEST ${replacementSha}` });
  assert.equal(conflict.response.status, 409);
  assert.equal(env.DB.sqlite.prepare('SELECT content_sha256 FROM slm_audio_assets').get().content_sha256, manifest.entries[0].sha256);
  env.DB.sqlite.close();
});

test('streamed oversized binary body is rejected before R2 write', async () => {
  const env = await bindings();
  const bytes = new Uint8Array([0xff]);
  const manifest = await manifestFor(bytes, env);
  const manifestSha = await canonicalAudioManifestSha256(manifest);
  const register = await call(env, '/api/v1/admin/audio/manifests', 'POST', { action: 'register', manifest, manifest_sha256: manifestSha, confirmation: `REGISTER AUDIO MANIFEST ${manifestSha}` });
  assert.equal(register.response.status, 201);
  const path = `/api/v1/admin/audio/manifests/${manifestSha}/assets/1/WORD-000001`;
  const request = new Request(`${origin}${path}`, { method: 'PUT', headers: { Origin: origin, Cookie: env.cookie, 'X-CSRF-Token': env.csrf,
    'CF-Connecting-IP': '192.0.2.10', 'content-type': 'audio/ogg', 'content-length': '2000001' }, body: new Uint8Array([0xff]), duplex: 'half' });
  const response = await handleAdminApi(request, env, new URL(`${origin}${path}`));
  assert.equal(response.status, 413);
  assert.equal(env.AUDIO.objects.size, 0);
  env.DB.sqlite.close();
});

test('signed review ingestion fails closed for missing trust, unknown reviewer, wrong role, invalid signature, stale or pending review', async () => {
  const bytes = new Uint8Array([0x52, 0x45, 0x56, 0x32]);
  {
    const env = await bindings(); env.AUDIO_REVIEWER_TRUST = undefined;
    await assertManifestRejected(env, await manifestFor(bytes, env));
  }
  {
    const env = await bindings(); const manifest = await manifestFor(bytes, env);
    manifest.entries[0].acceptance.mapping.reviewer_id = 'unknown-reviewer';
    await assertManifestRejected(env, manifest);
  }
  {
    const env = await bindings(); const manifest = await manifestFor(bytes, env);
    const bindingSha = await reviewManifestSha(manifest);
    manifest.entries[0].acceptance.mapping = await signReview(env, bindingSha, manifest.entries[0], 'mapping', Math.floor(Date.now() / 1000), undefined, 'pronunciation');
    await assertManifestRejected(env, manifest);
  }
  {
    const env = await bindings(); const manifest = await manifestFor(bytes, env);
    manifest.entries[0].acceptance.acoustics.signature = Buffer.alloc(64).toString('base64');
    await assertManifestRejected(env, manifest);
  }
  {
    const env = await bindings(); const manifest = await manifestFor(bytes, env);
    const bindingSha = await reviewManifestSha(manifest);
    manifest.entries[0].acceptance.rights = await signReview(env, bindingSha, manifest.entries[0], 'rights', Math.floor(Date.now() / 1000) - 181 * 24 * 60 * 60);
    await assertManifestRejected(env, manifest);
  }
  {
    const env = await bindings(); const manifest = await manifestFor(bytes, env);
    const bindingSha = await reviewManifestSha(manifest);
    manifest.entries[0].acceptance.pronunciation = await signReview(env, bindingSha, manifest.entries[0], 'pronunciation', Math.floor(Date.now() / 1000), 'pending');
    await assertManifestRejected(env, manifest);
  }
  {
    const env = await bindings(); const manifest = await manifestFor(bytes, env);
    manifest.entries[0].sha256 = 'f'.repeat(64);
    await assertManifestRejected(env, manifest);
  }
});

test('legacy v1 pending documents remain non-ingestible', async () => {
  const env = await bindings();
  const manifest = await manifestFor(new Uint8Array([0x50]), env);
  manifest.schema_version = 1;
  for (const [category] of Object.entries(REVIEW_CATEGORIES)) {
    manifest.entries[0].acceptance[category] = { status: 'pending', reviewer_id: '', reviewed_at: 0, evidence_sha256: null };
  }
  await assertManifestRejected(env, manifest);
});

test('Founder-attested practice batch binds exact bytes and rejects mismatched attestation, batch digest or missing binding', async () => {
  const env = await bindings();
  const practice = await practiceBatchFor(env);
  const wrongDigest = await call(env, '/api/v1/admin/audio/manifests/practice-batches', 'POST', { action: 'dry_run', batch_json: practice.batchText, batch_sha256: 'f'.repeat(64), r2_upload_receipt_sha256: 'f'.repeat(64) });
  assert.equal(wrongDigest.response.status, 422);
  assert.equal(wrongDigest.body.error, 'practice_batch_binding_invalid');
  const wrongReceipt = await call(env, '/api/v1/admin/audio/manifests/practice-batches', 'POST', { action: 'dry_run', batch_json: practice.batchText, batch_sha256: practice.batchSha, r2_upload_receipt_sha256: 'a'.repeat(64) });
  assert.equal(wrongReceipt.response.status, 422);
  assert.equal(wrongReceipt.body.error, 'practice_batch_binding_invalid');
  const altered = JSON.parse(practice.batchText); altered.founder_attestation_sha256 = 'a'.repeat(64);
  const alteredText = JSON.stringify(altered);
  const alteredSha = await sha256Hex(new TextEncoder().encode(alteredText));
  const wrongAttestation = await call(env, '/api/v1/admin/audio/manifests/practice-batches', 'POST', { action: 'dry_run', batch_json: alteredText, batch_sha256: alteredSha, r2_upload_receipt_sha256: 'f'.repeat(64) });
  assert.equal(wrongAttestation.response.status, 422);
  env.AUDIO_PRACTICE_RELEASE = undefined;
  const missingBinding = await call(env, '/api/v1/admin/audio/manifests/practice-batches', 'POST', { action: 'dry_run', batch_json: practice.batchText, batch_sha256: practice.batchSha, r2_upload_receipt_sha256: 'f'.repeat(64) });
  assert.equal(missingBinding.response.status, 404);
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM slm_audio_assets').get().n, 0);
  env.DB.sqlite.close();
});

test('attested practice batch validates per-asset digest, R2 bytes and mapping, then remains idempotent and non-graded', async () => {
  const env = await bindings();
  const practice = await practiceBatchFor(env);
  env.AUDIO.objects.set(practice.batch.entries[0].r2_key, { bytes: practice.bytes.slice(), customMetadata: {} });
  const dry = await call(env, '/api/v1/admin/audio/manifests/practice-batches', 'POST', { action: 'dry_run', batch_json: practice.batchText, batch_sha256: practice.batchSha, r2_upload_receipt_sha256: 'f'.repeat(64) });
  assert.equal(dry.response.status, 200);
  assert.equal(dry.body.ready_to_register, true);
  assert.equal(dry.body.ready_to_publish, false);
  assert.equal(dry.body.objects_invalid, 1);

  const tampered = JSON.parse(practice.batchText); tampered.entries[0].r2_key = 'slm-audio/v1/1/WORD-000001/not-the-digest.mp3';
  const tamperedText = JSON.stringify(tampered), tamperedSha = await sha256Hex(new TextEncoder().encode(tamperedText));
  const tamperedBinding = JSON.parse(env.AUDIO_PRACTICE_RELEASE); tamperedBinding.batch_sha256 = tamperedSha;
  env.AUDIO_PRACTICE_RELEASE = JSON.stringify(tamperedBinding);
  const invalidAsset = await call(env, '/api/v1/admin/audio/manifests/practice-batches', 'POST', { action: 'dry_run', batch_json: tamperedText, batch_sha256: tamperedSha, r2_upload_receipt_sha256: 'f'.repeat(64) });
  assert.equal(invalidAsset.response.status, 422);
  env.AUDIO_PRACTICE_RELEASE = JSON.stringify({ ...tamperedBinding, batch_sha256: practice.batchSha });

  const confirmation = `REGISTER AUDIO MANIFEST ${practice.batchSha}`;
  const registered = await call(env, '/api/v1/admin/audio/manifests/practice-batches', 'POST', { action: 'register', batch_json: practice.batchText, batch_sha256: practice.batchSha, r2_upload_receipt_sha256: 'f'.repeat(64), confirmation });
  assert.equal(registered.response.status, 201);
  const retried = await call(env, '/api/v1/admin/audio/manifests/practice-batches', 'POST', { action: 'register', batch_json: practice.batchText, batch_sha256: practice.batchSha, r2_upload_receipt_sha256: 'f'.repeat(64), confirmation });
  assert.equal(retried.response.status, 201);
  const draft = env.DB.sqlite.prepare('SELECT status,release_scope,pronunciation_verified,acceptance_json,storage_key FROM slm_audio_assets').get();
  assert.equal(draft.status, 'draft');
  assert.equal(draft.release_scope, 'non_graded_practice');
  assert.equal(draft.pronunciation_verified, 0);
  const stored = JSON.parse(draft.acceptance_json);
  assert.equal(stored.graded_eligible, false);
  assert.equal(stored.batch_sha256, practice.batchSha);

  const assetPath = `/api/v1/admin/audio/manifests/${practice.batchSha}/assets/1/WORD-000001`;
  const badBytes = new Uint8Array([0x01, 0x02]);
  const badRequest = new Request(`${origin}${assetPath}`, { method: 'PUT', headers: { Origin: origin, Cookie: env.cookie, 'X-CSRF-Token': env.csrf,
    'CF-Connecting-IP': '192.0.2.10', 'content-type': 'audio/mpeg' }, body: badBytes });
  const badResponse = await handleAdminApi(badRequest, env, new URL(`${origin}${assetPath}`));
  assert.equal(badResponse.status, 422);
  assert.equal(env.AUDIO.objects.size, 1);
  const validRequest = new Request(`${origin}${assetPath}`, { method: 'PUT', headers: { Origin: origin, Cookie: env.cookie, 'X-CSRF-Token': env.csrf,
    'CF-Connecting-IP': '192.0.2.10', 'content-type': 'audio/mpeg' }, body: practice.bytes });
  const uploaded = await handleAdminApi(validRequest, env, new URL(`${origin}${assetPath}`));
  assert.equal(uploaded.status, 200);
  assert.equal((await uploaded.json()).metadata_repaired, true);
  assert.equal(env.AUDIO.objects.get(draft.storage_key).customMetadata.sha256, practice.batch.entries[0].media_sha256);
  assert.equal(env.AUDIO.objects.get(draft.storage_key).customMetadata.manifest_sha256, practice.batchSha);
  const retryRequest = new Request(`${origin}${assetPath}`, { method: 'PUT', headers: { Origin: origin, Cookie: env.cookie, 'X-CSRF-Token': env.csrf,
    'CF-Connecting-IP': '192.0.2.10', 'content-type': 'audio/mpeg' }, body: practice.bytes });
  assert.equal(await (await handleAdminApi(retryRequest, env, new URL(`${origin}${assetPath}`))).status, 200);

  const publishPath = `/api/v1/admin/audio/manifests/practice-batches/${practice.batchSha}/publish`;
  const publish = body => call(env, publishPath, 'POST', body);
  const body = { batch_json: practice.batchText, batch_sha256: practice.batchSha, r2_upload_receipt_sha256: 'f'.repeat(64), confirmation: `PUBLISH AUDIO MANIFEST ${practice.batchSha}` };
  const object = env.AUDIO.objects.get(draft.storage_key), originalBytes = object.bytes;
  object.bytes = new Uint8Array([0x00, 0x00, 0x00, 0x00]);
  const corrupted = await publish(body);
  assert.equal(corrupted.response.status, 409);
  assert.equal(corrupted.body.error, 'audio_asset_integrity_failed');
  object.bytes = originalBytes;
  const published = await publish(body);
  assert.equal(published.response.status, 200, JSON.stringify(published.body));
  const repeatedPublish = await publish(body);
  assert.equal(repeatedPublish.response.status, 200);
  const row = env.DB.sqlite.prepare('SELECT status,release_scope,pronunciation_verified,acceptance_json FROM slm_audio_assets').get();
  assert.equal(row.status, 'published');
  assert.equal(row.release_scope, 'non_graded_practice');
  assert.equal(row.pronunciation_verified, 0);
  assert.equal(JSON.parse(row.acceptance_json).graded_eligible, false);
  const streamRow = env.DB.sqlite.prepare('SELECT * FROM slm_audio_assets').get();
  const streamed = await serveManifestAudio(new Request('https://api.test/audio'), env.AUDIO, streamRow);
  assert.equal(streamed.status, 200);
  assert.equal((await streamed.arrayBuffer()).byteLength, practice.bytes.byteLength);
  env.DB.sqlite.close();
});

test('audio batch publish rolls back partial updates when a row changes after inspection', async () => {
  const env = await bindings();
  const practice = await practiceBatchFor(env, new Uint8Array([0x50, 0x52, 0x41, 0x43]), 2);
  const confirmation = `REGISTER AUDIO MANIFEST ${practice.batchSha}`;
  const registered = await call(env, '/api/v1/admin/audio/manifests/practice-batches', 'POST', {
    action: 'register', batch_json: practice.batchText, batch_sha256: practice.batchSha,
    r2_upload_receipt_sha256: 'f'.repeat(64), confirmation
  });
  assert.equal(registered.response.status, 201);
  for (let index = 0; index < practice.batch.entries.length; index++) {
    const entry = practice.batch.entries[index];
    await env.AUDIO.put(entry.r2_key, practice.entryBytes[index], { customMetadata: { sha256: entry.media_sha256, manifest_sha256: practice.batchSha } });
  }
  const originalBatch = env.DB.batch.bind(env.DB);
  let injectRace = true;
  env.DB.batch = statements => {
    if (injectRace) {
      injectRace = false;
      env.DB.sqlite.prepare("UPDATE slm_audio_assets SET status='archived' WHERE level=1 AND word_id='WORD-000002'").run();
    }
    return originalBatch(statements);
  };
  const publishPath = `/api/v1/admin/audio/manifests/practice-batches/${practice.batchSha}/publish`;
  const published = await call(env, publishPath, 'POST', {
    batch_json: practice.batchText, batch_sha256: practice.batchSha, r2_upload_receipt_sha256: 'f'.repeat(64),
    confirmation: `PUBLISH AUDIO MANIFEST ${practice.batchSha}`
  });
  assert.equal(published.response.status, 409);
  assert.deepEqual(env.DB.sqlite.prepare('SELECT word_id,status FROM slm_audio_assets ORDER BY word_id').all().map(row => ({ ...row })), [
    { word_id: 'WORD-000001', status: 'draft' }, { word_id: 'WORD-000002', status: 'archived' }
  ]);
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM admin_audit_events WHERE event='audio_manifest_published'").get().n, 0);
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM slm_audio_publish_guard').get().n, 0);
  env.DB.sqlite.close();
});
