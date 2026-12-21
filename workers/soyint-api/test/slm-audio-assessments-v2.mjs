import test from 'node:test';
import assert from 'node:assert/strict';
import { fetch as workerFetch } from '../src/index.js';
import { handleSlmAudio, handleSlmV2Assessment, manifestEntryIsValid, gradedAssessmentAudioIsValid, sampleFinalVocabulary, scoreFourPart } from '../src/slm-audio-assessments-v2.js';
const acceptance = (level, word_id, sha256) => JSON.stringify({ schema_version: 2, level, word_id, sha256,
  manifest_sha256: 'b'.repeat(64), review_manifest_sha256: 'c'.repeat(64),
  mapping: { review_schema_version: 2, status: 'accepted', reviewed_at: 1, reviewer_id: 'test-mapper', evidence_sha256: 'a'.repeat(64) },
  pronunciation: { review_schema_version: 2, status: 'accepted', reviewed_at: 1, reviewer_id: 'test-pronunciation', evidence_sha256: 'a'.repeat(64) },
  acoustics: { review_schema_version: 2, status: 'accepted', reviewed_at: 1, reviewer_id: 'test-acoustics', evidence_sha256: 'a'.repeat(64) },
  rights: { review_schema_version: 2, status: 'approved', reviewed_at: 1, reviewer_id: 'test-rights', evidence_sha256: 'a'.repeat(64) },
  source_license: { review_schema_version: 2, status: 'approved', reviewed_at: 1, reviewer_id: 'test-license', evidence_sha256: 'a'.repeat(64) },
  voice_consent: { review_schema_version: 2, status: 'approved', reviewed_at: 1, reviewer_id: 'test-voice', evidence_sha256: 'a'.repeat(64) } });

function questions(count) {
  const section = Array.from({ length: count }, (_, i) => ({ word_id: `WORD-${String(i + 1).padStart(6, '0')}`, answer: 1, options: ['a', 'b'], hanzi: '爱' }));
  return { hanzi_translation: section, pinyin_hanzi: section, independent_writing: section, listening: section.map(row => ({ ...row, audio_required: true, authorized_plays: 1 })) };
}

function answersFor(rows, failed = []) {
  const answers = Object.fromEntries(['hanzi_translation', 'pinyin_hanzi', 'independent_writing', 'listening'].map(section => [section, {}]));
  for (const q of rows.hanzi_translation) answers.hanzi_translation[q.word_id] = failed.includes(q.word_id) ? 0 : 1;
  for (const q of rows.pinyin_hanzi) answers.pinyin_hanzi[q.word_id] = 1;
  // Empty cells intentionally model a wrong writing component; three other
  // components must still be enough for the word to pass.
  for (const q of rows.independent_writing) answers.independent_writing[q.word_id] = { cells: [] };
  for (const q of rows.listening) answers.listening[q.word_id] = 1;
  return answers;
}

test('four-part word pass uses three correct components and initial boundaries round up', () => {
  for (const n of [9, 10, 11, 17]) {
    const qs = questions(n), result = scoreFourPart(qs, answersFor(qs), 'initial');
    assert.equal(result.total, n);
    assert.equal(result.required, Math.ceil(n * 0.6));
    assert.equal(result.passed_words, n);
    const oneWrong = answersFor(qs, qs.hanzi_translation.slice(0, n - Math.ceil(n * 0.6) + 1).map(q => q.word_id));
    for (const q of qs.listening.slice(0, n - Math.ceil(n * 0.6) + 1)) q.authorized_plays = 0;
    assert.equal(scoreFourPart(qs, oneWrong, 'initial').passed_words, Math.ceil(n * 0.6) - 1);
  }
});

test('delayed and final thresholds and 30 percent sampling round up', () => {
  const qs = questions(11), delayed = scoreFourPart(qs, answersFor(qs), 'delayed');
  assert.equal(delayed.required, 10);
  assert.equal(scoreFourPart(qs, answersFor(qs), 'final_exam').required, 10);
  assert.equal(sampleFinalVocabulary(Array.from({ length: 9 }, (_, i) => i), () => 0).length, 3);
  assert.equal(sampleFinalVocabulary(Array.from({ length: 11 }, (_, i) => i), () => 0).length, 4);
  const sample = sampleFinalVocabulary(Array.from({ length: 100 }, (_, i) => i), () => 0);
  assert.equal(sample.length, 30);
  assert.equal(new Set(sample).size, 30);
});

test('manifest validator accepts only bounded published stable assets', () => {
  const hash = 'a'.repeat(64);
  const row = { level: 1, word_id: 'WORD-000001', status: 'published', release_scope: 'graded', pronunciation_verified: 1, verified_at: 1, content_sha256: hash, byte_length: 42, storage_key: `slm-audio/v1/1/WORD-000001/${hash}.mp3`, media_type: 'audio/mpeg', language: 'zh', pronunciation_type: 'lexical', acceptance_json: acceptance(1, 'WORD-000001', hash) };
  assert.equal(manifestEntryIsValid(row, 1, row.word_id), true);
  assert.equal(manifestEntryIsValid({ ...row, byte_length: 2_000_001 }, 1, row.word_id), false);
  assert.equal(manifestEntryIsValid({ ...row, storage_key: '../../secret' }, 1, row.word_id), false);
  assert.equal(manifestEntryIsValid({ ...row, storage_key: `slm-audio/v1/1/WORD-000001/${'b'.repeat(64)}.mp3` }, 1, row.word_id), false);
  assert.equal(manifestEntryIsValid({ ...row, verified_at: null }, 1, row.word_id), false);
  assert.equal(manifestEntryIsValid({ ...row, status: 'draft' }, 1, row.word_id), false);
  const missingEvidence = JSON.parse(row.acceptance_json); delete missingEvidence.mapping.evidence_sha256;
  assert.equal(manifestEntryIsValid({ ...row, acceptance_json: JSON.stringify(missingEvidence) }, 1, row.word_id), false);
  const practiceAcceptance = { schema_version: 3, release_scope: 'non_graded_practice', pronunciation_verified: false,
    graded_eligible: false, level: 1, word_id: row.word_id, sha256: hash, batch_sha256: 'b'.repeat(64),
    manifest_sha256: 'b'.repeat(64), r2_upload_receipt_sha256: 'f'.repeat(64), founder_attestation_sha256: 'c'.repeat(64), corpus_manifest_sha256: 'd'.repeat(64),
    canonical_mappings_sha256: 'e'.repeat(64), technical_qa: 'PASS_AFINFO_MP3_24000HZ_MONO' };
  const practiceRow = { ...row, release_scope: 'non_graded_practice', pronunciation_verified: 0, acceptance_json: JSON.stringify(practiceAcceptance) };
  assert.equal(manifestEntryIsValid(practiceRow, 1, row.word_id), true);
  assert.equal(gradedAssessmentAudioIsValid(practiceRow, 1, row.word_id), false);
  assert.equal(gradedAssessmentAudioIsValid(row, 1, row.word_id), true);
});

test('assessment-v2 API remains unavailable until both feature flags and audio binding exist', async () => {
  const current = { row: { id: 'learner', verified_at: 1 } };
  const url = new URL('https://example.invalid/api/v1/slm/assessment-v2');
  const response = await handleSlmV2Assessment(new Request(url), { DB: {} }, current, url);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'assessment_v2_unavailable' });
});

test('assessment-v2 write endpoints cancel actual oversized streams with absent and understated lengths', async () => {
  const current = { row: { id: 'learner-cap', verified_at: 1, csrf_token: 'csrf' } };
  const env = { DB: { prepare() { throw new Error('oversized request reached database'); } }, AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', SLM_ASSESSMENT_V2_ENABLED: 'true', SLM_AUDIO_ENABLED: 'true', SLM_AUDIO_BUCKET: {} };
  for (const [path, method, cap, status] of [
    ['/api/v1/slm/assessment-v2', 'POST', 8000, 422],
    ['/api/v1/slm/assessment-v2/audio-play', 'POST', 2048, 413],
    ['/api/v1/slm/assessment-v2', 'PUT', 240000, 413],
    ['/api/v1/slm/assessment-v2/submit', 'POST', 2048, 413],
  ]) {
    for (const contentLength of [null, '1']) {
      let canceled = false;
      const headers = { 'X-CSRF-Token': 'csrf', 'content-type': 'application/json' };
      if (contentLength !== null) headers['Content-Length'] = contentLength;
      const request = new Request(`https://example.invalid${path}`, {
        method, headers,
        body: new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(cap + 1)); }, cancel() { canceled = true; } }, { highWaterMark: 0 }),
        duplex: 'half',
      });
      const url = new URL(request.url);
      const response = await handleSlmV2Assessment(request, env, current, url);
      assert.equal(response.status, status, `${method} ${path} Content-Length=${contentLength}`);
      assert.equal(canceled, true, `${method} ${path} Content-Length=${contentLength}`);
    }
  }
});

test('central audio-off flags override any stale SLM audio and assessment switches', async () => {
  const current = { row: { id: 'learner', verified_at: 1 } };
  let dbTouched = false;
  const env = { DB: { prepare() { dbTouched = true; throw new Error('audio-off request must not query data'); } }, AUDIO_ENABLED: 'false', LISTENING_ENABLED: 'false', SLM_ASSESSMENT_V2_ENABLED: 'true', SLM_AUDIO_ENABLED: 'true', SLM_AUDIO_BUCKET: {} };
  const assessmentUrl = new URL('https://example.invalid/api/v1/slm/assessment-v2');
  const assessment = await handleSlmV2Assessment(new Request(assessmentUrl), env, current, assessmentUrl);
  assert.equal(assessment.status, 404);
  assert.deepEqual(await assessment.json(), { error: 'assessment_v2_unavailable' });
  const audioUrl = new URL('https://example.invalid/api/v1/slm/audio-manifest?level=1&word_id=WORD-000001');
  const audio = await handleSlmAudio(new Request(audioUrl), env, current, audioUrl);
  assert.equal(audio.status, 404);
  assert.deepEqual(await audio.json(), { error: 'audio_unavailable' });
  assert.equal(dbTouched, false);
});

test('attempt ownership, resume state and two-play limit are server persisted', async () => {
  const wordId = 'WORD-000001';
  const hash = 'a'.repeat(64);
  const asset = { level: 1, word_id: wordId, status: 'published', release_scope: 'graded', pronunciation_verified: 1, verified_at: 1, content_sha256: hash, byte_length: 3, storage_key: `slm-audio/v1/1/${wordId}/${hash}.mp3`, media_type: 'audio/mpeg', language: 'zh', pronunciation_type: 'lexical', acceptance_json: acceptance(1, wordId, hash) };
  const state = { questions: { hanzi_translation: [], pinyin_hanzi: [], independent_writing: [], listening: [{ word_id: wordId, answer: 0, options: ['爱', '家'], hanzi: '爱', audio_required: true, authorized_plays: 0 }] }, answers: { hanzi_translation: {}, pinyin_hanzi: {}, independent_writing: {}, listening: {} }, playback_counts: { [wordId]: 0 } };
  const row = { id: 'attempt-1', user_id: 'learner-1', level: 1, kind: 'initial', lesson_id: 'hsk-1-lesson-001', status: 'in_progress', section: 'listening', question_position: 0, revision: 1, state_json: JSON.stringify(state) };
  class DB {
    prepare(sql) { return { bind: (...args) => ({ first: async () => {
      if (sql.includes('FROM slm_assessment_v2_attempts WHERE id=? AND user_id=?')) return row.id === args[0] && row.user_id === args[1] ? { ...row } : null;
      if (sql.includes('FROM slm_audio_assets')) return asset;
      return null;
    }, run: async () => {
      if (sql.includes('UPDATE slm_assessment_v2_attempts SET state_json')) {
        if (row.revision !== args[3] || row.user_id !== args[2]) return { meta: { changes: 0 } };
        row.state_json = args[0]; row.revision += 1; return { meta: { changes: 1 } };
      }
      if (sql.includes('INSERT INTO slm_assessment_v2_audio_grants')) return { meta: { changes: 1 } };
      return { meta: { changes: 0 } };
    } }) }; }
  }
  const db = new DB(), env = { DB: db, AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', SLM_ASSESSMENT_V2_ENABLED: 'true', SLM_AUDIO_ENABLED: 'true', SLM_AUDIO_BUCKET: {} };
  const current = { row: { id: 'learner-1', verified_at: 1, csrf_token: 'csrf', hsk_level: 1 } };
  const url = new URL('https://example.invalid/api/v1/slm/assessment-v2');
  const wrongOwner = await handleSlmV2Assessment(new Request(url), env, { row: { ...current.row, id: 'learner-2' } }, url);
  assert.equal(wrongOwner.status, 404);
  const playUrl = new URL('https://example.invalid/api/v1/slm/assessment-v2/audio-play');
  const play = () => handleSlmV2Assessment(new Request(playUrl, { method: 'POST', headers: { 'X-CSRF-Token': 'csrf', 'content-type': 'application/json' }, body: JSON.stringify({ attempt_id: row.id, word_id: wordId }) }), env, current, playUrl);
  assert.equal((await play()).status, 200);
  let resumed = await handleSlmV2Assessment(new Request(url + '?attempt_id=' + row.id), env, current, new URL(url + '?attempt_id=' + row.id));
  assert.equal((await resumed.json()).playback_counts[wordId], 1);
  assert.equal((await play()).status, 200);
  assert.equal((await play()).status, 429);
  resumed = await handleSlmV2Assessment(new Request(url + '?attempt_id=' + row.id), env, current, new URL(url + '?attempt_id=' + row.id));
  assert.equal((await resumed.json()).playback_counts[wordId], 2);
});

function audioObjectFixture({ member = true, grantOwner = 'audio-owner' } = {}) {
  const hash='a'.repeat(64),wordId='WORD-000001';
  const asset={level:1,word_id:wordId,status:'published',release_scope:'graded',pronunciation_verified:1,verified_at:1,content_sha256:hash,byte_length:3,storage_key:`slm-audio/v1/1/${wordId}/${hash}.mp3`,media_type:'audio/mpeg',language:'zh',pronunciation_type:'lexical',acceptance_json:acceptance(1,wordId,hash)};
  let reads=[];
  const DB={
    prepare(sql){
      return {bind(...values){
        return {
          first:async()=>{
            if(sql.includes('FROM slm_curriculum_memberships'))return member?{ok:1}:null;
            if(sql.includes('FROM slm_assessment_v2_audio_grants'))return grantOwner===values[1]?{id:values[0],level:1}:null;
            if(sql.includes('FROM slm_audio_assets'))return asset;
            return null;
          },
          run:async()=>({meta:{changes:1}}),
          all:async()=>({results:[]})
        };
      }};
    }
  };
  const SLM_AUDIO_BUCKET={get:async key=>{reads.push(key);return{size:3,customMetadata:{sha256:hash,manifest_sha256:'b'.repeat(64)},body:new ReadableStream({start(controller){controller.enqueue(new Uint8Array([1,2,3]));controller.close();}})};}};
  return {env:{DB,AUDIO_ENABLED:'true',LISTENING_ENABLED:'true',SLM_AUDIO_ENABLED:'true',SLM_AUDIO_BUCKET},asset,getReads:()=>reads};
}

test('SLM audio object route serves only a verified private object with bounded manifest headers',async()=>{
  const fixture=audioObjectFixture(),url=new URL('https://api.test/api/v1/slm/audio/1/WORD-000001');
  const response=await handleSlmAudio(new Request(url),fixture.env,{row:{id:'audio-owner',verified_at:1,hsk_level:1}},url);
  assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'audio/mpeg');assert.equal(response.headers.get('content-length'),'3');
  assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('vary'),'Cookie');
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.equal(response.headers.get('etag'),`"${fixture.asset.content_sha256}"`);
  assert.equal((await response.arrayBuffer()).byteLength,3);assert.deepEqual(fixture.getReads(),[fixture.asset.storage_key]);
});

test('published audio manifest matches the CHAI direct-stream DTO and canonical URL',async()=>{
  const hash='a'.repeat(64),wordId='WORD-000001';
  const asset={level:1,word_id:wordId,status:'published',release_scope:'graded',pronunciation_verified:1,verified_at:1,content_sha256:hash,byte_length:42,storage_key:`slm-audio/v1/1/${wordId}/${hash}.mp3`,media_type:'audio/mpeg',language:'zh',pronunciation_type:'lexical',acceptance_json:acceptance(1,wordId,hash)};
  const DB={prepare(sql){return{bind(){return{
    first:async()=>sql.includes('slm_curriculum_memberships')?{ok:1}:null,
    all:async()=>({results:[asset]})
  };}};}};
  const env={DB,AUDIO_ENABLED:'true',LISTENING_ENABLED:'true',SLM_AUDIO_ENABLED:'true',AUDIO:{}};
  const url=new URL(`https://api.test/api/v1/slm/audio-manifest?level=1&word_id=${wordId}`);
  const response=await handleSlmAudio(new Request(url),env,{row:{id:'audio-owner',verified_at:1,hsk_level:1}},url);
  assert.equal(response.status,200);
  const envelope=await response.json();
  assert.equal(envelope.schema_version,1);
  assert.deepEqual(envelope.entries,[{
    word_id:wordId,language:'zh',pronunciation_type:'lexical',sha256:hash,bytes:42,
    media_type:'audio/mpeg',url:`/api/v1/slm/audio/1/${wordId}`
  }]);
  assert.deepEqual(Object.keys(envelope.entries[0]).sort(),['bytes','language','media_type','pronunciation_type','sha256','url','word_id']);
});

test('single practice control serves authenticated lesson manifest and direct stream while broad audio flags stay off', async () => {
  const hash = 'a'.repeat(64), wordId = 'WORD-001216';
  const acceptanceJson = JSON.stringify({ schema_version: 3, release_scope: 'non_graded_practice', pronunciation_verified: false,
    graded_eligible: false, level: 1, word_id: wordId, sha256: hash, batch_sha256: 'b'.repeat(64), manifest_sha256: 'b'.repeat(64),
    r2_upload_receipt_sha256: 'f'.repeat(64), founder_attestation_sha256: 'c'.repeat(64), corpus_manifest_sha256: 'd'.repeat(64),
    canonical_mappings_sha256: 'e'.repeat(64), technical_qa: 'PASS_AFINFO_MP3_24000HZ_MONO' });
  const asset = { level: 1, word_id: wordId, status: 'published', release_scope: 'non_graded_practice', pronunciation_verified: 0,
    verified_at: 1, content_sha256: hash, byte_length: 42, storage_key: `slm-audio/v1/1/${wordId}/${hash}.mp3`,
    media_type: 'audio/mpeg', language: 'zh', pronunciation_type: 'lexical', acceptance_json: acceptanceJson };
  const lessonMembers = [wordId, 'WORD-001103', 'WORD-001105', 'WORD-001106', 'WORD-001107', 'WORD-001104', 'WORD-001108', 'WORD-001109', 'WORD-001110']
    .map(word_id => ({ word_id }));
  const DB = { prepare(sql) { return { bind() { return {
    first: async () => sql.includes('slm_curriculum_memberships') ? { ok: 1 } : sql.includes('FROM slm_audio_assets') ? asset : null,
    all: async () => sql.includes('FROM slm_lesson_words') ? { results: lessonMembers } : { results: [asset] },
    run: async () => ({ meta: { changes: 1 } })
  }; } }; } };
  const audioBytes = new Uint8Array(42).fill(7);
  const env = { DB, AUDIO_PRACTICE_PLAYBACK_ENABLED: 'true', AUDIO_ENABLED: 'false', LISTENING_ENABLED: 'false', SLM_AUDIO_ENABLED: 'false',
    AUDIO_PRACTICE_RELEASE: JSON.stringify({ schema_version: 1, policy_id: 'founder-attested-nongraded-ai-practice-v1',
      founder_attestation_sha256: 'c'.repeat(64), batch_sha256: 'b'.repeat(64), r2_upload_receipt_sha256: 'f'.repeat(64),
      corpus_manifest_sha256: 'd'.repeat(64), asset_count: 20, canonical_mappings_sha256: 'e'.repeat(64), mapping_rows: 5067,
      allowed_use: 'non_graded_practice' }),
    AUDIO: { get: async () => ({ size: audioBytes.byteLength, customMetadata: { sha256: hash, manifest_sha256: 'b'.repeat(64) }, body: new ReadableStream({ start(controller) { controller.enqueue(audioBytes); controller.close(); } }) }) } };
  const url = new URL('https://api.test/api/v1/slm/audio-manifest?level=1&lesson_id=hsk-1-lesson-018');
  const response = await handleSlmAudio(new Request(url), env, { row: { id: 'practice-owner', verified_at: 1, hsk_level: 1 } }, url);
  assert.equal(response.status, 200);
  const dto = await response.json();
  assert.equal(dto.entries.length, 1);
  assert.equal(dto.entries[0].word_id, wordId);
  assert.equal(manifestEntryIsValid(asset, 1, wordId), true);
  assert.equal(gradedAssessmentAudioIsValid(asset, 1, wordId), false);

  const streamUrl = new URL(`https://api.test/api/v1/slm/audio/1/${wordId}`);
  const stream = await handleSlmAudio(new Request(streamUrl), env, { row: { id: 'practice-owner', verified_at: 1, hsk_level: 1 } }, streamUrl);
  assert.equal(stream.status, 200, await stream.clone().text());
  assert.equal(stream.headers.get('cache-control'), 'private, no-store');
  assert.equal((await stream.arrayBuffer()).byteLength, audioBytes.byteLength);
});

test('non-graded audio permits all published levels for a level-one learner', async () => {
  const current={row:{id:'practice-owner',verified_at:1,hsk_level:1}};
  const env={AUDIO_PRACTICE_PLAYBACK_ENABLED:'true',AUDIO_PRACTICE_RELEASE:JSON.stringify({schema_version:1,policy_id:'founder-attested-nongraded-ai-practice-v1',founder_attestation_sha256:'c'.repeat(64),batch_sha256:'b'.repeat(64),r2_upload_receipt_sha256:'f'.repeat(64),corpus_manifest_sha256:'d'.repeat(64),asset_count:20,canonical_mappings_sha256:'e'.repeat(64),mapping_rows:5067,allowed_use:'non_graded_practice'}),AUDIO:{},DB:{prepare(){return {bind(){return {first:async()=>({ok:1}),all:async()=>({results:[]})};}};}}};
  for(let level=1;level<=4;level++){
    const url=new URL('https://api.test/api/v1/slm/audio-manifest?level='+level+'&word_id=WORD-000001');
    const response=await handleSlmAudio(new Request(url),env,current,url);
    assert.equal(response.status,200);
  }
});

test('assessment audio grant refuses a published practice-only row before any R2 read', async () => {
  const hash = 'a'.repeat(64), wordId = 'WORD-000001';
  const row = { level: 1, word_id: wordId, status: 'published', release_scope: 'non_graded_practice', pronunciation_verified: 0,
    verified_at: 1, content_sha256: hash, byte_length: 3, storage_key: `slm-audio/v1/1/${wordId}/${hash}.mp3`,
    media_type: 'audio/mpeg', language: 'zh', pronunciation_type: 'lexical',
    acceptance_json: JSON.stringify({ schema_version: 3, release_scope: 'non_graded_practice', pronunciation_verified: false,
      graded_eligible: false, level: 1, word_id: wordId, sha256: hash, batch_sha256: 'b'.repeat(64), manifest_sha256: 'b'.repeat(64),
      r2_upload_receipt_sha256: 'f'.repeat(64), founder_attestation_sha256: 'c'.repeat(64), corpus_manifest_sha256: 'd'.repeat(64),
      canonical_mappings_sha256: 'e'.repeat(64), technical_qa: 'PASS_AFINFO_MP3_24000HZ_MONO' }) };
  let r2Reads = 0;
  const DB = { prepare(sql) { return { bind(...values) { return {
    first: async () => sql.includes('slm_assessment_v2_audio_grants') ? { id: values[0], level: 1 } : sql.includes('FROM slm_audio_assets') ? row : null,
    run: async () => ({ meta: { changes: 1 } })
  }; } }; } };
  const env = { DB, AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', SLM_AUDIO_ENABLED: 'true',
    AUDIO: { get: async () => { r2Reads++; return null; } } };
  const url = new URL(`https://api.test/api/v1/slm/audio/1/${wordId}?grant=single-use-test-grant`);
  const response = await handleSlmAudio(new Request(url), env, { row: { id: 'assessment-owner', verified_at: 1, hsk_level: 1 } }, url);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'audio_unavailable' });
  assert.equal(gradedAssessmentAudioIsValid(row, 1, wordId), false);
  assert.equal(r2Reads, 0);
});

test('SLM audio can use the existing private AUDIO bucket binding and rejects hash metadata drift',async()=>{
  const fixture=audioObjectFixture(),url=new URL('https://api.test/api/v1/slm/audio/1/WORD-000001');
  fixture.env.AUDIO=fixture.env.SLM_AUDIO_BUCKET;delete fixture.env.SLM_AUDIO_BUCKET;
  const response=await handleSlmAudio(new Request(url),fixture.env,{row:{id:'audio-owner',verified_at:1,hsk_level:1}},url);
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');
  const bad=audioObjectFixture();bad.env.SLM_AUDIO_BUCKET.get=async key=>{bad.getReads().push(key);return{size:3,customMetadata:{sha256:'b'.repeat(64)},body:new ReadableStream({start(controller){controller.enqueue(new Uint8Array([1,2,3]));controller.close();}})};};
  const mismatch=await handleSlmAudio(new Request(url),bad.env,{row:{id:'audio-owner',verified_at:1,hsk_level:1}},url);
  assert.equal(mismatch.status,404);assert.equal(await mismatch.text(),JSON.stringify({error:'audio_unavailable'}));
});

test('SLM audio object route rejects anonymous, guessed, and cross-owner grant requests before R2 reads',async()=>{
  let reads=0;const anonymousUrl='https://api.test/api/v1/slm/audio/1/WORD-000001';
  const anonymous=await workerFetch(new Request(anonymousUrl),{WEB_ORIGIN:'https://api.test',AUDIO_ENABLED:'true',LISTENING_ENABLED:'true',SLM_AUDIO_ENABLED:'true',SLM_AUDIO_BUCKET:{get:async()=>{reads++;return null;}}});
  assert.equal(anonymous.status,401);assert.equal(reads,0);
  const guessed=audioObjectFixture({member:false}),guessedUrl=new URL('https://api.test/api/v1/slm/audio/1/WORD-999999');
  const guessedResponse=await handleSlmAudio(new Request(guessedUrl),guessed.env,{row:{id:'audio-owner',verified_at:1,hsk_level:1}},guessedUrl);
  assert.equal(guessedResponse.status,404);assert.deepEqual(guessed.getReads(),[]);
  const crossOwner=audioObjectFixture({grantOwner:'audio-owner'}),grantUrl=new URL('https://api.test/api/v1/slm/audio/1/WORD-000001?grant=owned-by-audio-owner');
  const crossResponse=await handleSlmAudio(new Request(grantUrl),crossOwner.env,{row:{id:'different-user',verified_at:1,hsk_level:1}},grantUrl);
  assert.equal(crossResponse.status,404);assert.deepEqual(crossOwner.getReads(),[]);
});
