import { readAllowed } from './audio.js';
import { gradedAssessmentAudioIsValid, serveManifestAudio } from './audio-manifest.js';
import { readBoundedJson } from './request-body.js';
import { WRITING_ASSETS } from './writing-assets.generated.js';
import { validateStrokeTraces } from './writing-validation.js';

export const FOUR_COMPONENT_RULE_VERSION = 'soy-learning-four-component-v1';
export const FOUR_COMPONENTS = Object.freeze(['hanzi_meaning', 'pinyin_hanzi', 'handwriting', 'listening']);

const APPROVED = new Set(['founder_approved', 'human_approved', 'verified', 'approved']);
const encoder = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } });
const randomId = () => crypto.randomUUID();

function shuffle(rows) {
  const values = [...rows];
  for (let i = values.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

function approvedMeaning(payload, language) {
  const field = language === 'ru' ? 'meaning_ru' : language === 'tg' ? 'meaning_tg' : 'meaning_en';
  return (Array.isArray(payload?.[field]) ? payload[field] : []).find(item => APPROVED.has(String(item?.verification_status || '').toLowerCase()) && typeof item.value === 'string' && item.value.trim())?.value.trim() || '';
}

function hanziCharacters(hanzi) {
  return Array.from(hanzi).filter(character => /\p{Script=Han}/u.test(character));
}

function makeOptions(correct, distractors) {
  const values = shuffle([...new Set(distractors.filter(value => value && value !== correct))]).slice(0, 3);
  if (values.length !== 3) return null;
  const options = shuffle([{ id: randomId(), text: correct, correct: true }, ...values.map(text => ({ id: randomId(), text, correct: false }))]);
  return { options: options.map(({ id, text }) => ({ id, text })), correct_choice_id: options.find(option => option.correct).id };
}

export function finalExamSampleSize(vocabularyCount) {
  return Number.isInteger(vocabularyCount) && vocabularyCount > 0 ? Math.ceil(vocabularyCount * 0.3) : 0;
}

export function requiredPassedWords(total, thresholdPercent) {
  return Number.isInteger(total) && total > 0 && Number.isInteger(thresholdPercent) && thresholdPercent >= 1 && thresholdPercent <= 100
    ? Math.ceil(total * thresholdPercent / 100) : 0;
}

export function gradeFourComponentItems(items, answers) {
  if (!Array.isArray(items) || !items.length || !answers || typeof answers !== 'object' || Array.isArray(answers)) return null;
  const graded = items.map(item => {
    const componentResults = FOUR_COMPONENTS.map(component => answers[item.components[component].id] === true);
    const correct_components = componentResults.filter(Boolean).length;
    return { correct_components, passed: correct_components >= 3 };
  });
  const passedWords = graded.filter(item => item.passed).length;
  return { passed_words: passedWords, total_words: items.length, required_passed_words: null, percent: Math.floor(passedWords * 10000 / items.length) / 100, words: graded };
}

export function createFourComponentItems(rows, language, count = rows.length) {
  const prepared = (rows || []).map(row => {
    const payload = row.payload || row;
    const hanzi = String(payload.hanzi || '').trim();
    const characters = hanziCharacters(hanzi);
    const pinyin = String(payload.pinyin || '').trim();
    const meaning = approvedMeaning(payload, language);
    return { word_id: String(row.word_id || payload.word_id || ''), hanzi, pinyin, meaning, characters, payload };
  });
  const usable = prepared.filter(row => row.word_id && row.hanzi && row.pinyin && row.meaning && row.characters.length && row.characters.every(character => WRITING_ASSETS[character]?.medians?.length));
  if (usable.length !== prepared.length || !Number.isInteger(count) || count < 1 || count > usable.length) return null;
  const selected = shuffle(usable).slice(0, count);
  const items = [];
  for (const target of selected) {
    const alternatives = usable.filter(row => row.word_id !== target.word_id && row.hanzi !== target.hanzi);
    const meanings = makeOptions(target.meaning, alternatives.map(row => row.meaning));
    const hanzi = makeOptions(target.hanzi, alternatives.map(row => row.hanzi));
    const listening = makeOptions(target.meaning, alternatives.map(row => row.meaning));
    if (!meanings || !hanzi || !listening) return null;
    items.push({
      item_id: randomId(), word_id: target.word_id, hanzi: target.hanzi, pinyin: target.pinyin,
      characters: target.characters, meaning: target.meaning,
      components: {
        hanzi_meaning: { id: randomId(), options: meanings.options, correct_choice_id: meanings.correct_choice_id },
        pinyin_hanzi: { id: randomId(), options: hanzi.options, correct_choice_id: hanzi.correct_choice_id },
        handwriting: { id: randomId() },
        listening: { id: randomId(), options: listening.options, correct_choice_id: listening.correct_choice_id }
      }
    });
  }
  return items;
}

export function projectFourComponentAttempt(attempt) {
  const items = JSON.parse(attempt.questions_json).map(item => ({
    item_id: item.item_id,
    components: {
      hanzi_meaning: { id: item.components.hanzi_meaning.id, prompt: item.hanzi, options: item.components.hanzi_meaning.options },
      pinyin_hanzi: { id: item.components.pinyin_hanzi.id, prompt: item.pinyin, options: item.components.pinyin_hanzi.options },
      handwriting: { id: item.components.handwriting.id, pinyin: item.pinyin, meaning: item.meaning, character_count: item.characters.length, stroke_counts: item.characters.map(character => WRITING_ASSETS[character].stroke_count) },
      listening: { id: item.components.listening.id, options: item.components.listening.options }
    }
  }));
  const answers = JSON.parse(attempt.answers_json || '{}');
  return { attempt_id: attempt.id, level: Number(attempt.level), lesson_id: attempt.lesson_id || null, stage: attempt.stage, rule_version: attempt.rule_version, expires_at: Number(attempt.expires_at), items, answered_question_ids: Object.keys(answers), play_counts: JSON.parse(attempt.play_counts_json || '{}') };
}

function rateStatement(db, key, at) {
  return db.prepare(`INSERT INTO rate_limits(key,window_start,hit_count) VALUES(?,?,1)
    ON CONFLICT(key) DO UPDATE SET window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END,
    hit_count=CASE WHEN window_start<=? THEN 1 ELSE hit_count+1 END RETURNING hit_count`).bind(key, at, at - 600, at - 600);
}

async function writeAllowed(request, env, userId) {
  const secret = String(env.RATE_LIMIT_SECRET || '').trim();
  if (!secret || /^(configure-me|REPLACE_)/i.test(secret)) return null;
  const hash = async value => {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
    return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  };
  const [ip, account] = await Promise.all([hash(`${secret}:${request.headers.get('CF-Connecting-IP') || 'unknown'}`), hash(`${secret}:four-component:${userId}`)]);
  const at = now();
  const result = await env.DB.batch([rateStatement(env.DB, `four-component-ip:${ip}`, at), rateStatement(env.DB, `four-component-account:${account}`, at)]);
  return Number(result[0]?.results?.[0]?.hit_count) <= 4800 && Number(result[1]?.results?.[0]?.hit_count) <= 3000;
}

function pathMatches(path) {
  let match = path.match(/^\/api\/v1\/examinations\/lessons\/([1-4])\/([A-Za-z0-9_.:-]{1,80})\/(initial|delayed)\/(start|answer|submit)$/);
  if (match) return { level: Number(match[1]), lessonId: match[2], stage: match[3], action: match[4] };
  match = path.match(/^\/api\/v1\/examinations\/final\/([1-4])\/(start|answer|submit)$/);
  if (match) return { level: Number(match[1]), lessonId: null, stage: 'final', action: match[2] };
  return null;
}

async function learnerCanStudy(env, current, level) {
  if (!current.row.verified_at) return false;
  const onboarding = await env.DB.prepare('SELECT status FROM learner_onboarding WHERE user_id=?').bind(current.row.id).first();
  return onboarding?.status === 'completed' && level <= Number(current.row.hsk_level);
}

async function lessonRows(env, level, lessonId) {
  const result = await env.DB.prepare(`SELECT DISTINCT w.word_id,w.payload_json FROM course_lesson_word_mappings m
    JOIN curriculum_words w ON w.word_id=m.word_id AND w.level=CAST(m.level AS TEXT)
    WHERE m.level=? AND m.lesson_id=? AND m.review_status='approved' AND length(trim(m.source_record_id))>0
    AND lower(json_extract(w.payload_json,'$.verification_status')) IN ('founder_approved','human_approved','verified','approved') ORDER BY m.word_id`).bind(level, lessonId).all();
  return (result.results || []).flatMap(row => { try { return [{ word_id: row.word_id, payload: JSON.parse(row.payload_json) }]; } catch { return []; } });
}

async function vocabularyRows(env, level) {
  const result = await env.DB.prepare("SELECT word_id,payload_json FROM curriculum_words WHERE level=? AND lower(json_extract(payload_json,'$.verification_status')) IN ('founder_approved','human_approved','verified','approved') ORDER BY ordinal").bind(String(level)).all();
  return (result.results || []).flatMap(row => { try { return [{ word_id: row.word_id, payload: JSON.parse(row.payload_json) }]; } catch { return []; } });
}

async function publishedAudioRows(env, level, wordIds) {
  if (!wordIds.length) return [];
  const marks = wordIds.map(() => '?').join(',');
  const result = await env.DB.prepare(`SELECT * FROM slm_audio_assets WHERE level=? AND status='published'
    AND release_scope='graded' AND pronunciation_verified=1 AND word_id IN (${marks})`).bind(level, ...wordIds).all();
  return (result.results || []).filter(row => gradedAssessmentAudioIsValid(row, level, row.word_id));
}

async function prerequisites(env, userId, level, lessonId, stage, at) {
  if (stage === 'initial') {
    const completion = await env.DB.prepare('SELECT evidence_id FROM course_lesson_completions WHERE user_id=? AND level=? AND lesson_id=?').bind(userId, level, lessonId).first();
    return completion ? { allowed: true } : { allowed: false, error: 'lesson_not_complete' };
  }
  if (stage === 'delayed') {
    const initial = await env.DB.prepare("SELECT submitted_at FROM four_component_exam_attempts WHERE user_id=? AND level=? AND lesson_id=? AND stage='initial' AND status='submitted' AND passed=1 ORDER BY submitted_at DESC LIMIT 1").bind(userId, level, lessonId).first();
    if (!initial) return { allowed: false, error: 'initial_assessment_required' };
    const dueAt = Number(initial.submitted_at) + 7 * 86400;
    return at >= dueAt ? { allowed: true } : { allowed: false, error: 'delayed_assessment_not_due', due_at: dueAt };
  }
  const completed = await env.DB.prepare('SELECT id FROM course_completions WHERE user_id=? AND level=?').bind(userId, level).first();
  if (completed) return { allowed: false, error: 'course_already_completed' };
  const blocked = await env.DB.prepare(`SELECT COUNT(*) AS total FROM course_lesson_catalog l
    WHERE l.level=? AND l.approved=1 AND EXISTS(SELECT 1 FROM course_lesson_word_mappings m WHERE m.level=l.level AND m.lesson_id=l.lesson_id AND m.review_status='approved' AND length(trim(m.source_record_id))>0)
    AND (NOT EXISTS(SELECT 1 FROM course_lesson_completions c WHERE c.user_id=? AND c.level=l.level AND c.lesson_id=l.lesson_id)
      OR NOT EXISTS(SELECT 1 FROM four_component_exam_attempts a WHERE a.user_id=? AND a.level=l.level AND a.lesson_id=l.lesson_id AND a.stage='initial' AND a.status='submitted' AND a.passed=1)
      OR NOT EXISTS(SELECT 1 FROM four_component_exam_attempts d WHERE d.user_id=? AND d.level=l.level AND d.lesson_id=l.lesson_id AND d.stage='delayed' AND d.status='submitted' AND d.passed=1))`).bind(level, userId, userId, userId).first();
  return Number(blocked?.total || 0) === 0 ? { allowed: true } : { allowed: false, error: 'lesson_assessments_required', remaining_lessons: Number(blocked?.total || 0) };
}

async function findActive(env, current, route, at) {
  const row = await env.DB.prepare(`SELECT * FROM four_component_exam_attempts WHERE user_id=? AND level=? AND COALESCE(lesson_id,'')=? AND stage=? AND status='in_progress' AND expires_at>? ORDER BY created_at DESC LIMIT 1`).bind(current.row.id, route.level, route.lessonId || '', route.stage, at).first();
  if (row) return row;
  await env.DB.prepare("UPDATE four_component_exam_attempts SET status='expired' WHERE user_id=? AND level=? AND COALESCE(lesson_id,'')=? AND stage=? AND status='in_progress' AND expires_at<=?").bind(current.row.id, route.level, route.lessonId || '', route.stage, at).run();
  return null;
}

async function startAttempt(request, env, current, route) {
  const at = now();
  const active = await findActive(env, current, route, at);
  if (active) return json(projectFourComponentAttempt(active));
  const prerequisite = await prerequisites(env, current.row.id, route.level, route.lessonId, route.stage, at);
  if (!prerequisite.allowed) return json(prerequisite, 409);
  let rows = route.stage === 'final' ? await vocabularyRows(env, route.level) : await lessonRows(env, route.level, route.lessonId);
  if (!rows.length) return json({ error: 'four_component_vocabulary_unavailable' }, 503);
  if (route.stage === 'final') {
    const failed = await env.DB.prepare("SELECT submitted_at FROM four_component_exam_attempts WHERE user_id=? AND level=? AND stage='final' AND status='submitted' AND passed=0 ORDER BY submitted_at DESC LIMIT 1").bind(current.row.id, route.level).first();
    if (failed && at < Number(failed.submitted_at) + 86400) return json({ error: 'final_exam_cooldown', retry_at: Number(failed.submitted_at) + 86400 }, 429);
  }
  const sampleCount = route.stage === 'final' ? finalExamSampleSize(rows.length) : rows.length;
  const items = createFourComponentItems(rows, current.row.language === 'ru' ? 'ru' : current.row.language === 'tg' ? 'tg' : 'en', sampleCount);
  if (!items || !items.length) return json({ error: 'four_component_question_bank_unavailable' }, 503);
  const audioAssets = await publishedAudioRows(env, route.level, items.map(item => item.word_id));
  if (audioAssets.length !== items.length) return json({ error: 'audio_not_ready' }, 409);
  const id = randomId(), expiresAt = at + (route.stage === 'final' ? 4 * 3600 : 2 * 3600);
  try {
    await env.DB.prepare(`INSERT INTO four_component_exam_attempts(id,user_id,level,lesson_id,stage,rule_version,status,questions_json,answers_json,play_counts_json,expires_at,created_at)
      VALUES(?,?,?,?,?,?,'in_progress',?,'{}','{}',?,?)`).bind(id, current.row.id, route.level, route.lessonId, route.stage, FOUR_COMPONENT_RULE_VERSION, JSON.stringify(items), expiresAt, at).run();
  } catch {
    const other = await findActive(env, current, route, at);
    return other ? json(projectFourComponentAttempt(other)) : json({ error: 'four_component_attempt_unavailable' }, 503);
  }
  return json(projectFourComponentAttempt({ id, level: route.level, lesson_id: route.lessonId, stage: route.stage, rule_version: FOUR_COMPONENT_RULE_VERSION, expires_at: expiresAt, questions_json: JSON.stringify(items), answers_json: '{}' }), 201);
}

function parseBody(request, maxBytes = 70000) {
  return readBoundedJson(request, maxBytes).then(result => result.value);
}

async function ownedAttempt(env, current, route, attemptId, at) {
  const attempt = await env.DB.prepare("SELECT * FROM four_component_exam_attempts WHERE id=? AND user_id=? AND level=? AND stage=? AND COALESCE(lesson_id,'')=?").bind(attemptId, current.row.id, route.level, route.stage, route.lessonId || '').first();
  if (!attempt || attempt.status !== 'in_progress') return { error: 'attempt_unavailable', status: 409 };
  if (Number(attempt.expires_at) <= at) {
    await env.DB.prepare("UPDATE four_component_exam_attempts SET status='expired' WHERE id=? AND status='in_progress'").bind(attempt.id).run();
    return { error: 'attempt_expired', status: 410 };
  }
  return { attempt };
}

async function saveAnswer(request, env, current, route) {
  const body = await parseBody(request);
  if (!body || typeof body.attempt_id !== 'string' || typeof body.question_id !== 'string') return json({ error: 'invalid_answer' }, 422);
  const found = await ownedAttempt(env, current, route, body.attempt_id, now());
  if (!found.attempt) return json({ error: found.error }, found.status);
  const attempt = found.attempt, items = JSON.parse(attempt.questions_json), answers = JSON.parse(attempt.answers_json || '{}'), plays = JSON.parse(attempt.play_counts_json || '{}');
  if (Object.hasOwn(answers, body.question_id)) return json({ error: 'answer_already_saved' }, 409);
  let target, component;
  for (const item of items) for (const [name, data] of Object.entries(item.components)) if (data.id === body.question_id) { target = item; component = name; }
  if (!target || !component) return json({ error: 'question_unavailable' }, 404);
  let correct = false;
  if (component === 'handwriting') {
    const tracesByCharacter = body.answer?.traces_by_character;
    if (!Array.isArray(tracesByCharacter) || tracesByCharacter.length !== target.characters.length) return json({ error: 'invalid_writing_answer' }, 422);
    correct = tracesByCharacter.every((traces, index) => {
      const reference = WRITING_ASSETS[target.characters[index]];
      return reference && validateStrokeTraces(traces, reference.medians);
    });
  } else {
    const choice = String(body.answer?.choice_id || '');
    correct = component === 'listening' ? Number(plays[body.question_id] || 0) >= 1 && choice === target.components.listening.correct_choice_id :
      choice === target.components[component].correct_choice_id;
  }
  const path = `$."${body.question_id}"`;
  const result = await env.DB.prepare(`UPDATE four_component_exam_attempts SET answers_json=json_set(answers_json,?,json(?))
    WHERE id=? AND user_id=? AND status='in_progress' AND json_type(answers_json,?) IS NULL RETURNING id`).bind(path, JSON.stringify(correct), attempt.id, current.row.id, path).first();
  if (!result) return json({ error: 'answer_already_saved' }, 409);
  return json({ saved: true });
}

async function submitAttempt(request, env, current, route) {
  const body = await parseBody(request, 1000);
  if (!body || typeof body.attempt_id !== 'string') return json({ error: 'invalid_attempt' }, 422);
  const found = await ownedAttempt(env, current, route, body.attempt_id, now());
  if (!found.attempt) return json({ error: found.error }, found.status);
  const attempt = found.attempt, items = JSON.parse(attempt.questions_json), answers = JSON.parse(attempt.answers_json || '{}');
  if (items.some(item => FOUR_COMPONENTS.some(component => !Object.hasOwn(answers, item.components[component].id)))) return json({ error: 'assessment_incomplete' }, 409);
  const grade = gradeFourComponentItems(items, answers);
  if (!grade) return json({ error: 'assessment_unavailable' }, 503);
  const threshold = route.stage === 'initial' ? 60 : 90;
  const required = requiredPassedWords(items.length, threshold);
  const passed = grade.passed_words >= required;
  const at = now();
  const recoveryWordIds = items.filter((item, index) => !grade.words[index].passed).map(item => item.word_id);
  const result = { rule_version: attempt.rule_version, stage: route.stage, passed_words: grade.passed_words, total_words: grade.total_words, required_passed_words: required, threshold_percent: threshold, percent: grade.percent, passed, recovery_word_ids: recoveryWordIds, next_stage_due_at: route.stage === 'initial' && passed ? at + 7 * 86400 : null, retry_at: route.stage === 'final' && !passed ? at + 86400 : null };
  const update = await env.DB.prepare(`UPDATE four_component_exam_attempts SET status='submitted',result_json=?,score=?,total=?,threshold_percent=?,passed=?,submitted_at=?
    WHERE id=? AND user_id=? AND status='in_progress' AND expires_at>? RETURNING id`).bind(JSON.stringify(result), grade.passed_words, grade.total_words, threshold, Number(passed), at, attempt.id, current.row.id, at).first();
  if (!update) return json({ error: 'attempt_unavailable' }, 409);
  if (route.stage === 'final') {
    await env.DB.prepare(`INSERT INTO final_exam_attempts(id,user_id,level,bank_version,status,questions_json,result_json,score,total,threshold_percent,passed,expires_at,created_at,submitted_at)
      VALUES(?,?,?,?,'submitted',?,?,?,?,?,?,?,?,?)`).bind(attempt.id, current.row.id, route.level, attempt.rule_version, attempt.questions_json, JSON.stringify(result), grade.passed_words, grade.total_words, threshold, Number(passed), attempt.expires_at, attempt.created_at, at).run();
  }
  if (recoveryWordIds.length && route.stage !== 'final') {
    await env.DB.batch(recoveryWordIds.map(wordId => env.DB.prepare(`INSERT INTO current_vocabulary_mastery(user_id,level,word_id,mastered,evidence_attempt_id,updated_at)
      VALUES(?,?,?,0,?,?) ON CONFLICT(user_id,level,word_id) DO UPDATE SET mastered=0,evidence_attempt_id=excluded.evidence_attempt_id,updated_at=excluded.updated_at`).bind(current.row.id, route.level, wordId, attempt.id, at)));
  }
  await env.DB.prepare("INSERT OR IGNORE INTO learning_activity(user_id,source_kind,source_id,occurred_at) VALUES(?,'exam',?,?)").bind(current.row.id, attempt.id, at).run();
  const publicResult = { ...result, attempt_id: attempt.id };
  delete publicResult.recovery_word_ids;
  return json({ ok: true, result: publicResult });
}

async function serveExamAudio(request, env, current, url) {
  const match = url.pathname.match(/^\/api\/v1\/examinations\/audio\/([A-Za-z0-9-]{36})\/([A-Za-z0-9-]{36})$/);
  if (!match) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method_not_allowed' }, 405);
  if (!current.row.verified_at) return json({ error: 'email_not_verified' }, 403);
  if (env.AUDIO_ENABLED !== 'true' || env.LISTENING_ENABLED !== 'true' || env.FOUR_COMPONENT_EXAMS_ENABLED !== 'true' || !env.AUDIO) return json({ error: 'audio_unavailable' }, 503);
  const allowed = await readAllowed(request, env, current.row.id, 'exam-audio', 1600, 3200);
  if (allowed === null) return json({ error: 'service_unavailable' }, 503);
  if (!allowed) return json({ error: 'rate_limited' }, 429);
  const attempt = await env.DB.prepare("SELECT id,level,questions_json,play_counts_json,expires_at FROM four_component_exam_attempts WHERE id=? AND user_id=? AND status='in_progress'").bind(match[1], current.row.id).first();
  if (!attempt || Number(attempt.expires_at) <= now() || Number(attempt.level) > Number(current.row.hsk_level)) return json({ error: 'audio_unavailable' }, 404);
  let playCounts; try { playCounts = JSON.parse(attempt.play_counts_json || '{}'); } catch { return json({ error: 'audio_unavailable' }, 404); }
  if (Number(playCounts?.[match[2]] || 0) >= 2) return json({ error: 'play_limit_reached' }, 429);
  const items = JSON.parse(attempt.questions_json);
  const item = items.find(row => row.components.listening.id === match[2]);
  if (!item) return json({ error: 'audio_unavailable' }, 404);
  const path = `$."${match[2]}"`;
  const payload = await env.DB.prepare("SELECT payload_json FROM curriculum_words WHERE word_id=? AND level=? AND lower(json_extract(payload_json,'$.verification_status')) IN ('founder_approved','human_approved','verified','approved')").bind(item.word_id, String(attempt.level)).first();
  if (!payload) return json({ error: 'audio_unavailable' }, 404);
  try { JSON.parse(payload.payload_json); } catch { return json({ error: 'audio_unavailable' }, 404); }
  const asset = await env.DB.prepare("SELECT * FROM slm_audio_assets WHERE level=? AND word_id=? AND status='published' AND release_scope='graded' AND pronunciation_verified=1").bind(attempt.level, item.word_id).first();
  if (!gradedAssessmentAudioIsValid(asset, attempt.level, item.word_id)) return json({ error: 'audio_unavailable' }, 404);
  const response = await serveManifestAudio(request, env.AUDIO, asset);
  if (!response) return json({ error: 'audio_unavailable' }, 404);
  if (response.status >= 400) return response;
  const updated = await env.DB.prepare(`UPDATE four_component_exam_attempts SET play_counts_json=json_set(play_counts_json,?,COALESCE(json_extract(play_counts_json,?),0)+1)
    WHERE id=? AND status='in_progress' AND expires_at>? AND COALESCE(json_extract(play_counts_json,?),0)<2 RETURNING id`).bind(path, path, attempt.id, now(), path).first();
  if (!updated) return json({ error: 'play_limit_reached' }, 429);
  return response;
}

export async function handleFourComponentExamApi(request, env, current, url) {
  const audio = await serveExamAudio(request, env, current, url);
  if (audio) return audio;
  const route = pathMatches(url.pathname);
  if (!route) return null;
  if (env.FOUR_COMPONENT_EXAMS_ENABLED !== 'true') return json({ error: 'examinations_disabled' }, 503);
  if (env.AUDIO_ENABLED !== 'true' || env.LISTENING_ENABLED !== 'true' || !env.AUDIO) return json({ error: 'audio_unavailable' }, 503);
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!current.row.verified_at) return json({ error: 'email_not_verified' }, 403);
  if (request.headers.get('X-CSRF-Token') !== current.row.csrf_token) return json({ error: 'csrf_failed' }, 403);
  if (!await learnerCanStudy(env, current, route.level)) return json({ error: 'course_level_not_selected' }, 403);
  const allowed = await writeAllowed(request, env, current.row.id);
  if (allowed === null) return json({ error: 'service_unavailable' }, 503);
  if (!allowed) return json({ error: 'rate_limited' }, 429);
  if (route.action === 'start') return startAttempt(request, env, current, route);
  if (route.action === 'answer') return saveAnswer(request, env, current, route);
  return submitAttempt(request, env, current, route);
}
