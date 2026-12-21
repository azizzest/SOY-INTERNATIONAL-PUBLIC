import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAudioApi } from '../src/audio.js';
import { manifestEntryIsValid } from '../src/audio-manifest.js';
const review = (status, reviewer_id) => ({ review_schema_version: 2, status, reviewed_at: 1, reviewer_id, evidence_sha256: 'f'.repeat(64) });
const acceptance = (level, word_id, sha256) => JSON.stringify({ schema_version: 2, level, word_id, sha256, manifest_sha256: 'e'.repeat(64),
  mapping: review('accepted','test-mapper'), pronunciation: review('accepted','test-pronunciation'), acoustics: review('accepted','test-acoustics'),
  rights: review('approved','test-rights'), source_license: review('approved','test-license'), voice_consent: review('approved','test-voice') });
import { fetch as workerFetch } from '../src/index.js';

const current = { row: { id: 'user-1', verified_at: 1, hsk_level: 4 } };
const rateBatch = async () => [{ results: [{ hit_count: 1 }] }, { results: [{ hit_count: 1 }] }];

test('published audio manifest pins word, level, digest, type, and explicit verification', () => {
  const hash = 'a'.repeat(64);
  const row = { level: 1, word_id: 'WORD-000001', status: 'published', release_scope: 'graded', pronunciation_verified: 1, verified_at: 1, content_sha256: hash, byte_length: 3, storage_key: `slm-audio/v1/1/WORD-000001/${hash}.mp3`, media_type: 'audio/mpeg', language: 'zh', pronunciation_type: 'lexical', acceptance_json: acceptance(1, 'WORD-000001', hash) };
  assert.equal(manifestEntryIsValid(row, 1, row.word_id), true);
  assert.equal(manifestEntryIsValid({ ...row, storage_key: `slm-audio/v1/1/WORD-000001/${'b'.repeat(64)}.mp3` }, 1, row.word_id), false);
  assert.equal(manifestEntryIsValid({ ...row, verified_at: null }, 1, row.word_id), false);
  assert.equal(manifestEntryIsValid({ ...row, acceptance_json: '{}' }, 1, row.word_id), false);
  assert.equal(manifestEntryIsValid({ ...row, acceptance_json: acceptance(1, row.word_id, 'b'.repeat(64)) }, 1, row.word_id), false);
  const pendingRights = JSON.parse(row.acceptance_json); pendingRights.rights.status = 'pending';
  assert.equal(manifestEntryIsValid({ ...row, acceptance_json: JSON.stringify(pendingRights) }, 1, row.word_id), false);
  assert.equal(manifestEntryIsValid({ ...row, word_id: 'WORD-000002' }, 1, row.word_id), false);
});

test('audio API requires approved canonical vocabulary and keeps private response headers', async () => {
  const statements = [];
  const env = {
    AUDIO_ENABLED: 'true',
    LISTENING_ENABLED: 'true',
    RATE_LIMIT_SECRET: 'test-secret',
    DB: { prepare(sql) { return { bind(...values) { statements.push({ sql, values }); return { first: async () => sql.includes('learner_onboarding') ? { status: 'completed' } : sql.includes('slm_audio_assets') ? asset : { payload_json: JSON.stringify({ hanzi: '爱', pinyin: 'ài', verification_status: 'founder_approved' }) } }; } }; }, batch: rateBatch },
    AUDIO: { get: async key => { requestedKey.value = key; return { body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1, 2, 3])); controller.close(); } }), size: 3, customMetadata: { sha256: hash, manifest_sha256: 'e'.repeat(64) } }; } }
  };
  const hash = 'a'.repeat(64), requestedKey = { value: null };
  const asset = { level: 1, word_id: 'WORD-000001', status: 'published', release_scope: 'graded', pronunciation_verified: 1, verified_at: 1, content_sha256: hash, byte_length: 3, storage_key: `slm-audio/v1/1/WORD-000001/${hash}.mp3`, media_type: 'audio/mpeg', language: 'zh', pronunciation_type: 'lexical', acceptance_json: acceptance(1, 'WORD-000001', hash) };
  const response = await handleAudioApi(new Request('https://api.test/api/v1/audio/words/1/WORD-000001', { method: 'GET' }), env, current, new URL('https://api.test/api/v1/audio/words/1/WORD-000001'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'audio/mpeg');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(requestedKey.value, asset.storage_key);
  assert.equal((await response.arrayBuffer()).byteLength, 3);
  assert.ok(statements.some(item => /curriculum_words/.test(item.sql)));
  assert.ok(statements.some(item => /slm_audio_assets/.test(item.sql)));
});

test('audio API refuses unapproved vocabulary and levels above learner access', async () => {
  const env = { AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', RATE_LIMIT_SECRET: 'test-secret', AUDIO: { get: async () => null }, DB: { prepare(sql) { return { bind() { return { first: async () => sql.includes('learner_onboarding') ? { status: 'completed' } : { payload_json: JSON.stringify({ hanzi: '爱', pinyin: 'ài', verification_status: 'source_imported_unreviewed' }) } }; } }; }, batch: rateBatch } };
  const request = new Request('https://api.test/api/v1/audio/words/1/WORD-001');
  const response = await handleAudioApi(request, env, current, new URL(request.url));
  assert.equal(response.status, 404);
  const restricted = await handleAudioApi(new Request('https://api.test/api/v1/audio/words/4/WORD-001'), env, { row: { ...current.row, hsk_level: 2 } }, new URL('https://api.test/api/v1/audio/words/4/WORD-001'));
  assert.equal(restricted.status, 404);
});

test('audio API streams a single byte range and rejects an unsatisfiable range', async () => {
  const hash = 'c'.repeat(64), asset = { level: 1, word_id: 'WORD-000001', status: 'published', release_scope: 'graded', pronunciation_verified: 1, verified_at: 1, content_sha256: hash, byte_length: 4, storage_key: `slm-audio/v1/1/WORD-000001/${hash}.mp3`, media_type: 'audio/mpeg', language: 'zh', pronunciation_type: 'lexical', acceptance_json: acceptance(1, 'WORD-000001', hash) };
  const env = {
    AUDIO_ENABLED: 'true',
    LISTENING_ENABLED: 'true',
    RATE_LIMIT_SECRET: 'test-secret',
    DB: { prepare(sql) { return { bind() { return { first: async () => sql.includes('learner_onboarding') ? { status: 'completed' } : sql.includes('slm_audio_assets') ? asset : { payload_json: JSON.stringify({ hanzi: '爱', pinyin: 'ài', verification_status: 'founder_approved' }) } }; } }; }, batch: rateBatch },
    AUDIO: {
      head: async () => ({ size: 4, customMetadata: { sha256: hash, manifest_sha256: 'e'.repeat(64) } }),
      get: async (_key, options) => ({ body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(options.range.length)); controller.close(); } }), size: 4, customMetadata: { sha256: hash, manifest_sha256: 'e'.repeat(64) } })
    }
  };
  const url = new URL('https://api.test/api/v1/audio/words/1/WORD-000001');
  const partial = await handleAudioApi(new Request(url, { headers: { Range: 'bytes=1-2' } }), env, current, url);
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), 'bytes 1-2/4');
  assert.equal((await partial.arrayBuffer()).byteLength, 2);
  const invalid = await handleAudioApi(new Request(url, { headers: { Range: 'bytes=8-9' } }), env, current, url);
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), 'bytes */4');
});

test('Listening audio fails closed when disabled', async () => {
  const url = new URL('https://api.test/api/v1/audio/words/1/WORD-001');
  const env = { AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'false', AUDIO: { get: async () => { throw new Error('must not read bucket'); } }, DB: { prepare() { return { bind() { return { first: async () => ({ status: 'completed' }) }; } }; } } };
  const response = await handleAudioApi(new Request(url), env, current, url);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, 'audio_unavailable');
});

test('Listening audio limits per-account reads before retrieving objects', async () => {
  let objectReads = 0;
  const env = {
    AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', RATE_LIMIT_SECRET: 'test-secret',
    DB: {
      prepare(sql) { return { bind() { return { first: async () => sql.includes('learner_onboarding') ? { status: 'completed' } : { payload_json: JSON.stringify({ hanzi: '爱', pinyin: 'ài', verification_status: 'founder_approved' }) } }; } }; },
      batch: async () => [{ results: [{ hit_count: 1 }] }, { results: [{ hit_count: 121 }] }]
    },
    AUDIO: { get: async () => { objectReads++; return null; } }
  };
  const url = new URL('https://api.test/api/v1/audio/words/1/WORD-001');
  const response = await handleAudioApi(new Request(url), env, current, url);
  assert.equal(response.status, 429);
  assert.equal(objectReads, 0);
});

test('audio route is session-protected at the worker boundary', async () => {
  const response = await workerFetch(new Request('https://api.test/api/v1/audio/words/1/WORD-001', { headers: { Origin: 'https://web.test' } }), { WEB_ORIGIN: 'https://web.test' });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'unauthorized' });
});
