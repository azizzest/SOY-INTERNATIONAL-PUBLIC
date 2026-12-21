import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createFourComponentItems, finalExamSampleSize, gradeFourComponentItems, projectFourComponentAttempt, requiredPassedWords } from '../src/four-component-exam.js';
import { handleFourComponentExamApi } from '../src/four-component-exam.js';
import { WRITING_ASSETS } from '../src/writing-assets.generated.js';

const hsk1 = JSON.parse(readFileSync(new URL('../../../apps/chai/public/curriculum/v1/hsk-1.json', import.meta.url), 'utf8')).records;
const approved = hsk1.filter(row => ['founder_approved', 'human_approved', 'verified', 'approved'].includes(row.verification_status));
const items = createFourComponentItems(approved.slice(0, 8), 'en');
const acceptance = (level, word_id, sha256) => JSON.stringify({ schema_version: 2, level, word_id, sha256, manifest_sha256: 'b'.repeat(64), review_manifest_sha256: 'c'.repeat(64),
  mapping: { review_schema_version: 2, status: 'accepted', reviewed_at: 1, reviewer_id: 'test-mapper', evidence_sha256: 'a'.repeat(64) },
  pronunciation: { review_schema_version: 2, status: 'accepted', reviewed_at: 1, reviewer_id: 'test-pronunciation', evidence_sha256: 'a'.repeat(64) },
  acoustics: { review_schema_version: 2, status: 'accepted', reviewed_at: 1, reviewer_id: 'test-acoustics', evidence_sha256: 'a'.repeat(64) },
  rights: { review_schema_version: 2, status: 'approved', reviewed_at: 1, reviewer_id: 'test-rights', evidence_sha256: 'a'.repeat(64) },
  source_license: { review_schema_version: 2, status: 'approved', reviewed_at: 1, reviewer_id: 'test-license', evidence_sha256: 'a'.repeat(64) },
  voice_consent: { review_schema_version: 2, status: 'approved', reviewed_at: 1, reviewer_id: 'test-voice', evidence_sha256: 'a'.repeat(64) } });
const practiceAcceptance = (level, word_id, sha256) => JSON.stringify({ schema_version: 3, release_scope: 'non_graded_practice', pronunciation_verified: false,
  graded_eligible: false, level, word_id, sha256, batch_sha256: 'b'.repeat(64), manifest_sha256: 'b'.repeat(64), r2_upload_receipt_sha256: 'f'.repeat(64),
  founder_attestation_sha256: 'c'.repeat(64), corpus_manifest_sha256: 'd'.repeat(64), canonical_mappings_sha256: 'e'.repeat(64), technical_qa: 'PASS_AFINFO_MP3_24000HZ_MONO' });
const audioManifestRows = rows => rows.map(({ word_id }) => {
  const hash = 'a'.repeat(64);
  return { level: 1, word_id, status: 'published', release_scope: 'graded', pronunciation_verified: 1, verified_at: 1, content_sha256: hash, byte_length: 2, storage_key: `slm-audio/v1/1/${word_id}/${hash}.mp3`, media_type: 'audio/mpeg', language: 'zh', pronunciation_type: 'lexical', acceptance_json: acceptance(1, word_id, hash) };
});

test('four component items are versioned and expose no canonical IDs, answers, or audio filenames', () => {
  assert.equal(items.length, 8);
  const attempt = projectFourComponentAttempt({ id: 'attempt-token', level: 1, stage: 'initial', rule_version: 'soy-learning-four-component-v1', expires_at: 100, questions_json: JSON.stringify(items), answers_json: '{}' });
  const serialized = JSON.stringify(attempt);
  assert.equal(attempt.rule_version, 'soy-learning-four-component-v1');
  assert.equal(attempt.items.length, 8);
  assert.doesNotMatch(serialized, /word_id|correct_choice_id|\.mp3|hsk-1\//);
  for (const item of attempt.items) assert.deepEqual(Object.keys(item.components).sort(), ['handwriting', 'hanzi_meaning', 'listening', 'pinyin_hanzi']);
});

test('one word passes at three correct components and totals count words, not answers', () => {
  const answers = {};
  for (const item of items) for (const [index, component] of Object.values(item.components).entries()) answers[component.id] = index > 0;
  const grade = gradeFourComponentItems(items, answers);
  assert.equal(grade.passed_words, items.length);
  assert.equal(grade.total_words, items.length);
  assert.equal(grade.percent, 100);
  const oneFailed = { ...answers, [items[0].components.hanzi_meaning.id]: false, [items[0].components.pinyin_hanzi.id]: false };
  assert.equal(gradeFourComponentItems(items, oneFailed).passed_words, items.length - 1);
});

test('lesson and final cutoffs use ceiling word counts and final samples use complete vocabulary size', () => {
  assert.equal(requiredPassedWords(11, 60), 7);
  assert.equal(requiredPassedWords(11, 90), 10);
  assert.equal(finalExamSampleSize(1110), 333);
  assert.equal(finalExamSampleSize(2199), 660);
});

test('four-component assessment rejects practice-only audio and does not create a graded attempt', async () => {
  const lessonRows = approved.filter(row => /^WORD-\d{6}$/.test(row.word_id)).slice(0, 8).map(row => ({ word_id: row.word_id, payload: row }));
  const practiceRows = audioManifestRows(lessonRows).map(row => ({ ...row, release_scope: 'non_graded_practice', pronunciation_verified: 0,
    acceptance_json: practiceAcceptance(row.level, row.word_id, row.content_sha256) }));
  let inserted = false;
  const db = {
    prepare(sql) { return { bind() { return {
      first: async () => sql.includes('learner_onboarding') ? { status: 'completed' } : sql.includes('course_lesson_completions') ? { evidence_id: 'done' } : null,
      all: async () => sql.includes('course_lesson_word_mappings') ? { results: lessonRows.map(row => ({ word_id: row.word_id, payload_json: JSON.stringify(row.payload) })) } : sql.includes('slm_audio_assets') ? { results: practiceRows } : { results: [] },
      run: async () => { if (sql.includes('INSERT INTO four_component_exam_attempts')) inserted = true; return { meta: { changes: 1 } }; }
    }; } }; },
    batch: async statements => statements.map(() => ({ results: [{ hit_count: 1 }] }))
  };
  const env = { DB: db, RATE_LIMIT_SECRET: 'test-secret', AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', FOUR_COMPONENT_EXAMS_ENABLED: 'true', AUDIO: {} };
  const current = { row: { id: 'audio-not-ready', verified_at: 1, hsk_level: 4, language: 'en', csrf_token: 'csrf' } };
  const url = new URL('https://api.test/api/v1/examinations/lessons/1/lesson-1/initial/start');
  const response = await handleFourComponentExamApi(new Request(url, { method: 'POST', headers: { 'X-CSRF-Token': 'csrf', 'content-type': 'application/json' }, body: '{}' }), env, current, url);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, 'audio_not_ready');
  assert.equal(inserted, false);
});

test('final examination samples the complete eligible pool, starts a fresh attempt, and enforces failed-attempt cooldown', async () => {
  const sourceRows = approved.filter(row => /^WORD-\d{6}$/.test(row.word_id)).slice(0, 12).map(row => ({ word_id: row.word_id, payload: row }));
  const attempts = new Map(); let lastFailure = null;
  const db = {
    prepare(sql) {
      return { bind(...args) { return {
        first: async () => {
          if (sql.includes('learner_onboarding')) return { status: 'completed' };
          if (sql.includes('SELECT * FROM four_component_exam_attempts')) return [...attempts.values()].find(row => row.user_id === args[0] && row.level === args[1] && (row.lesson_id || '') === args[2] && row.stage === args[3] && row.status === 'in_progress' && row.expires_at > args[4]) || null;
          if (sql.includes('SELECT id FROM course_completions')) return null;
          if (sql.includes('COUNT(*) AS total FROM course_lesson_catalog')) return { total: 0 };
          if (sql.includes("stage='final' AND status='submitted' AND passed=0")) return lastFailure;
          return null;
        },
        all: async () => sql.includes('FROM curriculum_words') ? { results: sourceRows.map(row => ({ word_id: row.word_id, payload_json: JSON.stringify(row.payload) })) } : sql.includes('FROM slm_audio_assets') ? { results: audioManifestRows(sourceRows.filter(row => args.slice(1).includes(row.word_id))) } : { results: [] },
        run: async () => {
          if (sql.includes('INSERT INTO four_component_exam_attempts')) {
            const [id, user_id, level, lesson_id, stage, rule_version, questions_json, expires_at, created_at] = args;
            attempts.set(id, { id, user_id, level, lesson_id, stage, rule_version, status: 'in_progress', questions_json, answers_json: '{}', play_counts_json: '{}', expires_at, created_at });
          }
          return { meta: { changes: 1 } };
        }
      }; } };
    },
    batch: async statements => statements.map(() => ({ results: [{ hit_count: 1 }] }))
  };
  const env = { DB: db, RATE_LIMIT_SECRET: 'test-secret', AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', FOUR_COMPONENT_EXAMS_ENABLED: 'true', AUDIO: {} };
  const current = { row: { id: 'final-learner', verified_at: 1, hsk_level: 4, language: 'en', csrf_token: 'csrf' } };
  const url = new URL('https://api.test/api/v1/examinations/final/1/start');
  const request = () => new Request(url, { method: 'POST', headers: { 'X-CSRF-Token': 'csrf', 'content-type': 'application/json' }, body: '{}' });
  const first = await handleFourComponentExamApi(request(), env, current, url);
  assert.equal(first.status, 201, await first.clone().text());
  const firstPublic = await first.json();
  const firstInternal = JSON.parse(attempts.get(firstPublic.attempt_id).questions_json);
  assert.equal(firstInternal.length, 4);
  assert.ok(firstInternal.every(item => sourceRows.some(row => row.word_id === item.word_id)));
  assert.equal(JSON.stringify(firstPublic).includes('word_id'), false);

  attempts.get(firstPublic.attempt_id).status = 'submitted';
  const next = await handleFourComponentExamApi(request(), env, current, url);
  assert.equal(next.status, 201);
  const nextPublic = await next.json();
  assert.notEqual(nextPublic.attempt_id, firstPublic.attempt_id);
  attempts.get(nextPublic.attempt_id).status = 'submitted';

  const submittedAt = Math.floor(Date.now() / 1000) - 60;
  lastFailure = { submitted_at: submittedAt };
  const cooledDown = await handleFourComponentExamApi(request(), env, current, url);
  assert.equal(cooledDown.status, 429);
  assert.equal((await cooledDown.json()).retry_at, submittedAt + 86400);
});

test('server grades per word, preserves a resumable attempt, and allows 3-of-4 without a component minimum', async () => {
  const lessonRows = approved.filter(row => /^WORD-\d{6}$/.test(row.word_id)).slice(0, 8).map(row => ({ word_id: row.word_id, payload: row }));
  const attempts = new Map();
  const scale = 280 / 1024, yOrigin = 320 - (20 + 124 * scale);
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => {
              if (sql.includes('learner_onboarding')) return { status: 'completed' };
              if (sql.includes('course_lesson_completions')) return { evidence_id: 'legacy-lesson-complete' };
              if (sql.includes('SELECT * FROM four_component_exam_attempts')) {
                const ownedId = args.find(value => typeof value === 'string' && attempts.has(value));
                if (ownedId) return attempts.get(ownedId);
                return [...attempts.values()].find(row => row.user_id === args[0] && Number(row.level) === Number(args[1]) && (row.lesson_id || '') === args[2] && row.stage === args[3] && row.status === 'in_progress' && Number(row.expires_at) > args[4]) || null;
              }
              if (sql.includes('RETURNING id')) {
                const id = args.find(value => typeof value === 'string' && attempts.has(value));
                const attempt = attempts.get(id);
                if (sql.includes('answers_json=json_set')) {
                  const questionId = args[0].match(/\$\."([^"]+)"/)[1];
                  if (Object.hasOwn(JSON.parse(attempt.answers_json), questionId)) return null;
                  const answers = JSON.parse(attempt.answers_json); answers[questionId] = JSON.parse(args[1]); attempt.answers_json = JSON.stringify(answers); return { id };
                }
                if (sql.includes("SET status='submitted'")) {
                  attempt.status = 'submitted'; attempt.result_json = args[0]; attempt.score = args[1]; attempt.total = args[2]; attempt.threshold_percent = args[3]; attempt.passed = args[4]; attempt.submitted_at = args[5]; return { id };
                }
              }
              return null;
            },
            all: async () => sql.includes('course_lesson_word_mappings') ? { results: lessonRows.map(row => ({ word_id: row.word_id, payload_json: JSON.stringify(row.payload) })) } : sql.includes('FROM slm_audio_assets') ? { results: audioManifestRows(lessonRows) } : { results: [] },
            run: async () => {
              if (sql.includes('INSERT INTO four_component_exam_attempts')) {
                const [id, user_id, level, lesson_id, stage, rule_version, questions_json, expires_at, created_at] = args;
                attempts.set(id, { id, user_id, level, lesson_id, stage, rule_version, status: 'in_progress', questions_json, answers_json: '{}', play_counts_json: '{}', expires_at, created_at });
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    },
    batch: async statements => statements.map(() => ({ results: [{ hit_count: 1 }] }))
  };
  const env = { DB: db, RATE_LIMIT_SECRET: 'test-secret', AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', FOUR_COMPONENT_EXAMS_ENABLED: 'true', AUDIO: {} };
  const current = { row: { id: 'learner-1', verified_at: 1, hsk_level: 4, language: 'en', csrf_token: 'csrf' } };
  const url = new URL('https://api.test/api/v1/examinations/lessons/1/lesson-1/initial/start');
  const request = () => new Request(url, { method: 'POST', headers: { 'X-CSRF-Token': 'csrf', 'content-type': 'application/json' }, body: '{}' });
  const start = await handleFourComponentExamApi(request(), env, current, url);
  assert.equal(start.status, 201);
  const publicAttempt = await start.json();
  assert.equal(publicAttempt.items.length, 8);
  assert.equal('word_id' in publicAttempt.items[0], false);
  const resumed = await handleFourComponentExamApi(request(), env, current, url);
  assert.equal((await resumed.json()).attempt_id, publicAttempt.attempt_id);

  const internal = JSON.parse(attempts.get(publicAttempt.attempt_id).questions_json);
  for (const [itemIndex, item] of internal.entries()) {
    const missedWord = itemIndex < 4;
    const path = `/api/v1/examinations/lessons/1/lesson-1/initial/answer`;
    const send = async (questionId, answer) => handleFourComponentExamApi(new Request(`https://api.test${path}`, { method: 'POST', headers: { 'X-CSRF-Token': 'csrf', 'content-type': 'application/json' }, body: JSON.stringify({ attempt_id: publicAttempt.attempt_id, question_id: questionId, answer }) }), env, current, new URL(`https://api.test${path}`));
    const wrong = component => item.components[component].options.find(option => option.id !== item.components[component].correct_choice_id).id;
    assert.equal((await send(item.components.hanzi_meaning.id, { choice_id: missedWord ? wrong('hanzi_meaning') : item.components.hanzi_meaning.correct_choice_id })).status, 200);
    assert.equal((await send(item.components.pinyin_hanzi.id, { choice_id: missedWord ? wrong('pinyin_hanzi') : item.components.pinyin_hanzi.correct_choice_id })).status, 200);
    const traces_by_character = missedWord ? item.characters.map(() => []) : item.characters.map(character => WRITING_ASSETS[character].medians.map(stroke => stroke.map(([x, y]) => [20 + x * scale, yOrigin - y * scale])));
    assert.equal((await send(item.components.handwriting.id, { traces_by_character })).status, 200);
    // The listening component is intentionally wrong; three other correct
    // components are sufficient for this word to pass.
    assert.equal((await send(item.components.listening.id, { choice_id: item.components.listening.options.find(option => option.id !== item.components.listening.correct_choice_id).id })).status, 200);
  }
  const submitUrl = new URL(url.href.replace('/start', '/submit'));
  const submit = await handleFourComponentExamApi(new Request(submitUrl, { method: 'POST', headers: { 'X-CSRF-Token': 'csrf', 'content-type': 'application/json' }, body: JSON.stringify({ attempt_id: publicAttempt.attempt_id }) }), env, current, submitUrl);
  const result = (await submit.json()).result;
  assert.equal(result.passed_words, 4);
  assert.equal(result.total_words, 8);
  assert.equal(result.required_passed_words, 5);
  assert.equal(result.passed, false);
  assert.equal(result.threshold_percent, 60);
  assert.equal(JSON.stringify(result).includes('word_id'), false);
  const retry = await handleFourComponentExamApi(request(), env, current, url);
  assert.equal(retry.status, 201);
  assert.notEqual((await retry.json()).attempt_id, publicAttempt.attempt_id);
});

test('delayed assessments preserve the seven-day due date from a passed initial assessment', async () => {
  const submittedAt = Math.floor(Date.now() / 1000) - 86400;
  const db = {
    prepare(sql) { return { bind() { return {
      first: async () => {
        if (sql.includes('learner_onboarding')) return { status: 'completed' };
        if (sql.includes('SELECT * FROM four_component_exam_attempts')) return null;
        if (sql.includes("stage='initial' AND status='submitted' AND passed=1")) return { submitted_at: submittedAt };
        return null;
      },
      run: async () => ({ meta: { changes: 1 } })
    }; } }; },
    batch: async statements => statements.map(() => ({ results: [{ hit_count: 1 }] }))
  };
  const env = { DB: db, RATE_LIMIT_SECRET: 'test-secret', AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', FOUR_COMPONENT_EXAMS_ENABLED: 'true', AUDIO: {} };
  const current = { row: { id: 'delayed-learner', verified_at: 1, hsk_level: 4, language: 'en', csrf_token: 'csrf' } };
  const url = new URL('https://api.test/api/v1/examinations/lessons/1/lesson-1/delayed/start');
  const request = new Request(url, { method: 'POST', headers: { 'X-CSRF-Token': 'csrf', 'content-type': 'application/json' }, body: '{}' });
  const response = await handleFourComponentExamApi(request, env, current, url);
  assert.equal(response.status, 409);
  const result = await response.json();
  assert.equal(result.error, 'delayed_assessment_not_due');
  assert.equal(result.due_at, submittedAt + 7 * 86400);
});

test('four-component answer route cancels an oversized unknown-length stream before lookup', async () => {
  let canceled = false;
  const db = { batch: async () => [{ results: [{ hit_count: 1 }] }, { results: [{ hit_count: 1 }] }], prepare() { return { bind() { return { first: async () => ({ status: 'completed' }) }; } }; } };
  const env = { DB: db, RATE_LIMIT_SECRET: 'test-secret', AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', FOUR_COMPONENT_EXAMS_ENABLED: 'true', AUDIO: {} };
  const current = { row: { id: 'oversized-four-component', verified_at: 1, hsk_level: 1, csrf_token: 'csrf' } };
  const url = new URL('https://api.test/api/v1/examinations/lessons/1/lesson-1/initial/answer');
  const request = new Request(url, { method: 'POST', headers: { 'X-CSRF-Token': 'csrf', 'content-type': 'application/json' }, body: new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(70001)); }, cancel() { canceled = true; } }, { highWaterMark: 0 }), duplex: 'half' });
  const response = await handleFourComponentExamApi(request, env, current, url);
  assert.equal(response.status, 422); assert.equal(canceled, true);
});

test('final listening audio has an opaque URL, generic metadata, and a server-enforced two-request cap', async () => {
  const [source] = approved.filter(row => /^WORD-\d{6}$/.test(row.word_id));
  const item = createFourComponentItems([{ word_id: source.word_id, payload: source }, ...approved.slice(1, 8).map(row => ({ word_id: row.word_id, payload: row }))], 'en', 1)[0];
  const hash = 'a'.repeat(64), asset = { level: 1, word_id: item.word_id, status: 'published', release_scope: 'graded', pronunciation_verified: 1, verified_at: 1, content_sha256: hash, byte_length: 2, storage_key: `slm-audio/v1/1/${item.word_id}/${hash}.mp3`, media_type: 'audio/mpeg', language: 'zh', pronunciation_type: 'lexical', acceptance_json: acceptance(1, item.word_id, hash) };
  const attemptId = crypto.randomUUID();
  const attempt = { id: attemptId, user_id: 'learner-1', level: 1, status: 'in_progress', expires_at: Math.floor(Date.now() / 1000) + 3600, questions_json: JSON.stringify([item]), play_counts_json: '{}' };
  const env = {
    AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', FOUR_COMPONENT_EXAMS_ENABLED: 'true', RATE_LIMIT_SECRET: 'test-secret',
    DB: {
      prepare(sql) { return { bind(...args) { return {
        first: async () => {
          if (sql.includes('SELECT id,level,questions_json,play_counts_json')) return attempt;
          if (sql.includes('UPDATE four_component_exam_attempts SET play_counts_json')) {
            const path = args[0], id = path.match(/\$\."([^"]+)"/)[1], plays = JSON.parse(attempt.play_counts_json);
            if (Number(plays[id] || 0) >= 2) return null;
            plays[id] = Number(plays[id] || 0) + 1; attempt.play_counts_json = JSON.stringify(plays); return { id: attempt.id };
          }
          if (sql.includes('SELECT payload_json FROM curriculum_words')) return { payload_json: JSON.stringify(source) };
          if (sql.includes('FROM slm_audio_assets')) return asset;
          return null;
        }
      }; } }; },
      batch: async statements => statements.map(() => ({ results: [{ hit_count: 1 }] }))
    },
    AUDIO: { get: async key => ({ body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([4, 2])); controller.close(); } }), size: 2, customMetadata: { sha256: hash, manifest_sha256: 'b'.repeat(64) } }) }
  };
  const current = { row: { id: 'learner-1', verified_at: 1, hsk_level: 4 } };
  const url = new URL(`https://api.test/api/v1/examinations/audio/${attemptId}/${item.components.listening.id}`);
  const request = () => new Request(url, { headers: { Origin: 'https://web.test' } });
  const first = await handleFourComponentExamApi(request(), env, current, url);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('content-disposition'), null);
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  assert.equal((await first.arrayBuffer()).byteLength, 2);
  const second = await handleFourComponentExamApi(request(), env, current, url);
  assert.equal(second.status, 200);
  const third = await handleFourComponentExamApi(request(), env, current, url);
  assert.equal(third.status, 429);
  assert.equal((await third.json()).error, 'play_limit_reached');
});

test('four-component exam playback refuses a practice-only row before reading R2 or charging a play', async () => {
  const [source] = approved.filter(row => /^WORD-\d{6}$/.test(row.word_id));
  const item = createFourComponentItems([{ word_id: source.word_id, payload: source }, ...approved.slice(1, 8).map(row => ({ word_id: row.word_id, payload: row }))], 'en', 1)[0];
  const hash = 'a'.repeat(64), asset = { level: 1, word_id: item.word_id, status: 'published', release_scope: 'non_graded_practice', pronunciation_verified: 0,
    verified_at: 1, content_sha256: hash, byte_length: 2, storage_key: `slm-audio/v1/1/${item.word_id}/${hash}.mp3`, media_type: 'audio/mpeg', language: 'zh', pronunciation_type: 'lexical',
    acceptance_json: practiceAcceptance(1, item.word_id, hash) };
  const attemptId = crypto.randomUUID();
  const attempt = { id: attemptId, user_id: 'learner-1', level: 1, status: 'in_progress', expires_at: Math.floor(Date.now() / 1000) + 3600,
    questions_json: JSON.stringify([item]), play_counts_json: '{}' };
  let r2Reads = 0;
  const env = { AUDIO_ENABLED: 'true', LISTENING_ENABLED: 'true', FOUR_COMPONENT_EXAMS_ENABLED: 'true', RATE_LIMIT_SECRET: 'test-secret',
    DB: { prepare(sql) { return { bind() { return { first: async () => sql.includes('SELECT id,level,questions_json,play_counts_json') ? attempt
      : sql.includes('SELECT payload_json FROM curriculum_words') ? { payload_json: JSON.stringify(source) }
        : sql.includes('FROM slm_audio_assets') ? asset : null }; } }; },
      batch: async statements => statements.map(() => ({ results: [{ hit_count: 1 }] })) },
    AUDIO: { get: async () => { r2Reads++; return null; } } };
  const current = { row: { id: 'learner-1', verified_at: 1, hsk_level: 4 } };
  const url = new URL(`https://api.test/api/v1/examinations/audio/${attemptId}/${item.components.listening.id}`);
  const response = await handleFourComponentExamApi(new Request(url, { headers: { Origin: 'https://web.test' } }), env, current, url);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, 'audio_unavailable');
  assert.equal(r2Reads, 0);
  assert.equal(attempt.play_counts_json, '{}');
});

test('four-component examination endpoints fail closed when disabled', async () => {
  const url = new URL('https://api.test/api/v1/examinations/final/1/start');
  const request = new Request(url, { method: 'POST', headers: { 'X-CSRF-Token': 'csrf', 'content-type': 'application/json' }, body: '{}' });
  const current = { row: { id: 'learner-1', verified_at: 1, hsk_level: 4, csrf_token: 'csrf' } };
  let dbTouched = false;
  const env = { DB: { prepare() { dbTouched = true; throw new Error('disabled endpoint must not access exam data'); } } };
  const response = await handleFourComponentExamApi(request, env, current, url);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, 'examinations_disabled');
  assert.equal(dbTouched, false);
});
