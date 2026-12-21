import { derivedWordRows, handleDerivedCharacter, serveDerivedAudio } from './practice-derived-audio.js';
import { WRITING_ASSETS } from './writing-assets.generated.js';
import { evaluateWriting, writingCharacters, validWritingCells } from './slm-handwriting.js';
import { questionsFor } from './slm-assessments.js';
import { readBoundedJson } from './request-body.js';
import { gradedAssessmentAudioIsValid, manifestEntryIsValid, practiceAudioBinding, practiceManifestEntryIsValid, serveManifestAudio } from './audio-manifest.js';

export const V2_SECTIONS = Object.freeze(['hanzi_translation', 'pinyin_hanzi', 'independent_writing', 'listening']);
export const V2_VERSION = 2;
const reply = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', vary: 'Cookie', 'x-content-type-options': 'nosniff', ...headers } });
const csrfOk = (request, current) => request.headers.get('X-CSRF-Token') === current.row.csrf_token;
const now = () => Math.floor(Date.now() / 1000);
const randomId = () => crypto.randomUUID();
const randomIndex = upper => crypto.getRandomValues(new Uint32Array(1))[0] % upper;
const safeAnswers = () => Object.fromEntries(V2_SECTIONS.map(section => [section, {}]));
const shuffle = values => { const out = [...values]; for (let i = out.length - 1; i > 0; i--) { const j = randomIndex(i + 1); [out[i], out[j]] = [out[j], out[i]]; } return out; };

function approvedMeaning(word, language) {
  const rows = word[`meaning_${language}`] || [];
  return rows.filter(row => typeof row === 'string' || ['founder_approved', 'human_approved', 'verified', 'approved'].includes(String(row?.verification_status || '').toLowerCase()))
    .map(row => typeof row === 'string' ? row : row?.value).find(value => typeof value === 'string' && value.trim())?.trim() || null;
}

export function scoreFourPart(questions, answers, kind) {
  const rows = Object.fromEntries(questions.hanzi_translation.map(question => [question.word_id, Object.fromEntries(V2_SECTIONS.map(section => [section, false]))]));
  for (const section of V2_SECTIONS) {
    const byWord = new Map((questions[section] || []).map(question => [question.word_id, question]));
    for (const [wordId, question] of byWord) {
      const submitted = answers?.[section]?.[wordId];
      if (section === 'independent_writing') {
        if (!submitted?.cells || !validWritingCells(submitted.cells)) continue;
        const assets = writingCharacters(question.hanzi).map(character => WRITING_ASSETS[character]);
        if (assets.length && assets.every(Boolean)) rows[wordId][section] = evaluateWriting(submitted.cells, assets, { guided: false }).outcome === 'passed';
      } else if (section === 'listening') {
        if (!question.audio_required || Number(question.authorized_plays) < 1 || Number(question.authorized_plays) > 2) continue;
        rows[wordId][section] = Number.isInteger(submitted) && submitted === question.answer;
      } else rows[wordId][section] = Number.isInteger(submitted) && submitted === question.answer;
    }
  }
  const passedWords = Object.values(rows).filter(parts => V2_SECTIONS.filter(section => parts[section]).length >= 3).length;
  const total = Object.keys(rows).length;
  const sampled = kind === 'final_exam';
  const required = Math.ceil(total * (sampled ? 0.9 : kind === 'delayed' ? 0.9 : 0.6));
  return { words: rows, passed_words: passedWords, total, required, format_version: V2_VERSION, kind };
}

export function sampleFinalVocabulary(words, random) {
  if (!Array.isArray(words) || !words.length) return [];
  const selected = [...words];
  for (let i = selected.length - 1; i > 0; i--) { const j = typeof random === 'function' ? Math.floor(random() * (i + 1)) : randomIndex(i + 1); [selected[i], selected[j]] = [selected[j], selected[i]]; }
  return selected.slice(0, Math.ceil(words.length * 0.3));
}

export { manifestEntryIsValid } from './audio-manifest.js';
export { gradedAssessmentAudioIsValid } from './audio-manifest.js';
const audioBucket = env => env.AUDIO || env.SLM_AUDIO_BUCKET;

function buildQuestions(words, language) {
  const base = questionsFor(words, language, words);
  if (!base) return null;
  const listenFromMeaning = crypto.getRandomValues(new Uint8Array(1))[0] % 2 === 1;
  const listening = words.map(word => {
    const target = listenFromMeaning ? word.meaning : word.hanzi;
    const values = words.filter(other => other.word_id !== word.word_id && (listenFromMeaning ? other.meaning !== word.meaning : other.hanzi !== word.hanzi)).map(other => listenFromMeaning ? other.meaning : other.hanzi);
    if (!target || new Set(values).size < 3) return null;
    const options = shuffle([target, ...shuffle([...new Set(values)]).slice(0, 3)]);
    return { word_id: word.word_id, task: listenFromMeaning ? 'understand' : 'recognize', prompt: 'audio', options, answer: options.indexOf(target), audio_required: true, authorized_plays: 0, hanzi: word.hanzi };
  });
  if (listening.some(question => !question)) return null;
  return { ...base, listening };
}

function publicAttempt(row, state) {
  const questions = Object.fromEntries(V2_SECTIONS.map(section => [section, (state.questions[section] || []).map(question => {
    const { answer, authorized_plays, ...publicQuestion } = question;
    return { ...publicQuestion, ...(section === 'independent_writing' ? { writing_cells: writingCharacters(question.hanzi).length } : {}) };
  })]));
  const result = row.status === 'submitted' ? state.result || null : null;
  return { attempt_id: row.id, format_version: V2_VERSION, kind: row.kind, level: Number(row.level), lesson_id: row.lesson_id, status: row.status, section: row.section, question_position: Number(row.question_position), revision: Number(row.revision), questions, answers: state.answers, playback_counts: state.playback_counts, result };
}

async function loadAttempt(db, id, user, statuses = ['in_progress', 'submitted']) {
  const placeholders = statuses.map(() => '?').join(',');
  const row = await db.prepare(`SELECT * FROM slm_assessment_v2_attempts WHERE id=? AND user_id=? AND status IN (${placeholders})`).bind(id, user, ...statuses).first();
  return row ? { row, state: JSON.parse(row.state_json) } : null;
}

async function lessonWords(db, level, lessonId) {
  const found = await db.prepare(`SELECT m.word_id,m.public_payload_json AS payload
    FROM slm_lesson_words w JOIN slm_curriculum_memberships m ON m.level=w.level AND m.word_id=w.word_id
    WHERE w.level=? AND w.lesson_id=? ORDER BY w.ordinal`).bind(level, lessonId).all();
  return (found.results || []).map(row => ({ word_id: row.word_id, ...JSON.parse(row.payload || '{}') }));
}

async function audioRows(db, level, ids) {
  if (!ids.length) return [];
  const marks = ids.map(() => '?').join(',');
  const result = await db.prepare(`SELECT * FROM slm_audio_assets WHERE level=? AND status='published' AND release_scope='graded' AND pronunciation_verified=1 AND word_id IN (${marks})`).bind(level, ...ids).all();
  return result.results || [];
}

async function practiceAudioRows(db, level, ids, binding) {
  if (!ids.length || !binding) return [];
  const marks = ids.map(() => '?').join(',');
  const result = await db.prepare(`SELECT * FROM slm_audio_assets WHERE level=? AND status='published'
    AND release_scope='non_graded_practice' AND pronunciation_verified=0
    AND word_id IN (${marks})`).bind(level, ...ids).all();
  return result.results || [];
}

async function startAttempt(request, env, current) {
  const db = env.DB, user = current.row.id;
  const parsed = await readBoundedJson(request, 8000);
  if (parsed.tooLarge) return reply({ error: 'invalid_assessment' }, 422);
  const body = parsed.value;
  const level = Number(body?.level), kind = body?.kind, lessonId = typeof body?.lesson_id === 'string' ? body.lesson_id : null;
  if (!body || !Number.isInteger(level) || level < 1 || level > Math.min(4, Number(current.row.hsk_level) || 1)
    || !['initial', 'delayed', 'recovery', 'final_exam'].includes(kind) || !/^[\w-]{8,100}$/.test(body.idempotency_key || '')
    || !['en', 'ru', 'tg'].includes(body.language)) return reply({ error: 'invalid_assessment' }, 422);
  const prior = await db.prepare('SELECT * FROM slm_assessment_v2_attempts WHERE user_id=? AND idempotency_key=?').bind(user, body.idempotency_key).first();
  if (prior) return reply(publicAttempt(prior, JSON.parse(prior.state_json)));
  const at = now(); let words;
  if (kind === 'final_exam') {
    const eligibility = await db.prepare(`SELECT COUNT(*) AS lessons_total,
      SUM(CASE WHEN EXISTS(SELECT 1 FROM slm_learning_sessions s WHERE s.user_id=? AND s.level=l.level AND s.lesson_id=l.lesson_id AND s.status='completed') THEN 1 ELSE 0 END) AS lessons_completed,
      SUM(CASE WHEN EXISTS(SELECT 1 FROM slm_assessment_v2_attempts a WHERE a.user_id=? AND a.level=l.level AND a.lesson_id=l.lesson_id AND a.kind='initial' AND a.status='submitted' AND a.passed=1)
        AND EXISTS(SELECT 1 FROM slm_assessment_v2_attempts d WHERE d.user_id=? AND d.level=l.level AND d.lesson_id=l.lesson_id AND d.kind='delayed' AND d.status='submitted' AND d.passed=1) THEN 1 ELSE 0 END) AS assessments_passed
      FROM slm_lessons l WHERE l.level=? AND l.is_recovery=0`).bind(user, user, user, level).first();
    if (!eligibility || Number(eligibility.lessons_total) < 1 || Number(eligibility.lessons_completed) !== Number(eligibility.lessons_total) || Number(eligibility.assessments_passed) !== Number(eligibility.lessons_total)) return reply({ error: 'final_not_eligible' }, 403);
    const failed = await db.prepare("SELECT submitted_at FROM slm_assessment_v2_attempts WHERE user_id=? AND level=? AND kind='final_exam' AND status='submitted' AND passed=0 ORDER BY submitted_at DESC LIMIT 1").bind(user, level).first();
    if (failed && Number(failed.submitted_at) + 86400 > at) return reply({ error: 'final_cooldown', retry_at: Number(failed.submitted_at) + 86400 }, 403);
    const all = await db.prepare('SELECT m.word_id,m.public_payload_json AS payload FROM slm_curriculum_memberships m WHERE m.level=? ORDER BY m.ordinal').bind(level).all();
    words = sampleFinalVocabulary((all.results || []).map(row => ({ word_id: row.word_id, ...JSON.parse(row.payload || '{}') })));
  } else {
    if (!lessonId || !/^hsk-[1-4]-(?:lesson|v2-lesson)-\d{3}$/.test(lessonId) && !(kind === 'recovery' && /^recovery-[\w-]{4,80}$/.test(lessonId))) return reply({ error: 'invalid_lesson' }, 422);
    if (kind === 'initial') {
      const complete = await db.prepare("SELECT 1 AS ok FROM slm_learning_sessions s WHERE user_id=? AND level=? AND lesson_id=? AND status='completed' AND EXISTS(SELECT 1 FROM json_each(s.answers_json) WHERE json_extract(value,'$.phase')='complete') LIMIT 1").bind(user, level, lessonId).first();
      if (!complete) return reply({ error: 'lesson_incomplete' }, 409);
    }
    if (kind === 'recovery') {
      const owned = await db.prepare("SELECT 1 AS ok FROM slm_recovery_lessons WHERE id=? AND user_id=? AND level=? AND status='completed'").bind(lessonId, user, level).first();
      if (!owned) return reply({ error: 'recovery_unavailable' }, 404);
    }
    if (kind === 'delayed') {
      const schedule = await db.prepare("SELECT * FROM slm_assessment_v2_retention_schedules WHERE user_id=? AND level=? AND lesson_id=? AND status='scheduled'").bind(user, level, lessonId).first();
      if (!schedule) return reply({ error: 'assessment_unavailable' }, 404);
      if (Number(schedule.eligible_at) > at) return reply({ error: 'assessment_not_eligible' }, 403);
    }
    words = await lessonWords(db, level, lessonId);
  }
  if (!words?.length || words.length > 200) return reply({ error: 'assessment_unavailable' }, 404);
  const assets = await audioRows(db, level, words.map(word => word.word_id));
  const byId = new Map(assets.filter(row => gradedAssessmentAudioIsValid(row, level, row.word_id)).map(row => [row.word_id, row]));
  if (!audioBucket(env) || words.some(word => !byId.has(word.word_id))) return reply({ error: 'audio_not_ready' }, 409);
  const assessmentWords = words.map(word => ({ ...word, meaning: approvedMeaning(word, body.language) }));
  const questions = buildQuestions(assessmentWords, body.language);
  if (!questions) return reply({ error: 'assessment_options_unavailable' }, 409);
  const id = randomId(), section = V2_SECTIONS[0];
  const state = { questions, answers: safeAnswers(), playback_counts: Object.fromEntries(words.map(word => [word.word_id, 0])), language: body.language };
  const insert = db.prepare(`INSERT INTO slm_assessment_v2_attempts(id,user_id,level,lesson_id,kind,format_version,status,idempotency_key,section,question_position,revision,state_json,created_at)
    VALUES(?,?,?, ?,?,2,'in_progress',?,?,0,1,?,?) ON CONFLICT(user_id,idempotency_key) DO NOTHING`).bind(id, user, level, lessonId, kind, body.idempotency_key, section, JSON.stringify(state), at);
  const result = kind === 'delayed'
    ? await db.batch([insert, db.prepare("UPDATE slm_assessment_v2_retention_schedules SET status='in_progress',delayed_attempt_id=? WHERE user_id=? AND level=? AND lesson_id=? AND eligible_at<=? AND status='scheduled' AND delayed_attempt_id IS NULL").bind(id, user, level, lessonId, at)])
    : [await insert.run()];
  if (!Number(result[0]?.meta?.changes || 0)) return reply({ error: 'assessment_conflict' }, 409);
  if (kind === 'delayed' && !Number(result[1]?.meta?.changes || 0)) { await db.prepare("UPDATE slm_assessment_v2_attempts SET status='expired' WHERE id=? AND user_id=?").bind(id, user).run(); return reply({ error: 'assessment_already_claimed' }, 409); }
  const created = await db.prepare('SELECT * FROM slm_assessment_v2_attempts WHERE id=? AND user_id=?').bind(id, user).first();
  return reply(publicAttempt(created, state), 201);
}

export async function handleSlmV2Assessment(request, env, current, url) {
  if (!url.pathname.startsWith('/api/v1/slm/assessment-v2')) return null;
  if (env.AUDIO_ENABLED !== 'true' || env.LISTENING_ENABLED !== 'true' || env.SLM_ASSESSMENT_V2_ENABLED !== 'true' || env.SLM_AUDIO_ENABLED !== 'true' || !audioBucket(env)) return reply({ error: 'assessment_v2_unavailable' }, 404);
  if (!current.row.verified_at) return reply({ error: 'email_not_verified' }, 403);
  const db = env.DB, user = current.row.id;
  if (request.method === 'POST' && url.pathname === '/api/v1/slm/assessment-v2') {
    if (!csrfOk(request, current)) return reply({ error: 'csrf_failed' }, 403);
    return startAttempt(request, env, current);
  }
  if (request.method === 'GET' && url.pathname === '/api/v1/slm/assessment-v2') {
    const found = await loadAttempt(db, url.searchParams.get('attempt_id'), user);
    return found ? reply(publicAttempt(found.row, found.state)) : reply({ error: 'assessment_unavailable' }, 404);
  }
  if (request.method === 'POST' && url.pathname === '/api/v1/slm/assessment-v2/audio-play') {
    if (!csrfOk(request, current)) return reply({ error: 'csrf_failed' }, 403);
    const parsed = await readBoundedJson(request, 2048); if (parsed.tooLarge) return reply({ error: 'payload_too_large' }, 413);
    const body = parsed.value;
    const found = body && await loadAttempt(db, body.attempt_id, user, ['in_progress']);
    if (!found) return reply({ error: 'assessment_unavailable' }, 404);
    if (found.row.section !== 'listening') return reply({ error: 'audio_not_current_section' }, 409);
    const currentQuestion = found.state.questions.listening[Number(found.row.question_position)];
    const question = found.state.questions.listening.find(item => item.word_id === body.word_id);
    if (!question || currentQuestion?.word_id !== body.word_id) return reply({ error: 'audio_unavailable' }, 404);
    const count = Number(found.state.playback_counts[body.word_id] || 0);
    if (count >= 2) return reply({ error: 'audio_play_limit' }, 429);
    const asset = await db.prepare("SELECT * FROM slm_audio_assets WHERE level=? AND word_id=? AND status='published' AND release_scope='graded' AND pronunciation_verified=1").bind(found.row.level, body.word_id).first();
    if (!gradedAssessmentAudioIsValid(asset, found.row.level, body.word_id)) return reply({ error: 'audio_unavailable' }, 404);
    const grant = randomId(), at = now();
    found.state.playback_counts[body.word_id] = count + 1;
    question.authorized_plays = count + 1;
    const saved = await db.prepare("UPDATE slm_assessment_v2_attempts SET state_json=?,revision=revision+1 WHERE id=? AND user_id=? AND status='in_progress' AND revision=? AND section='listening'").bind(JSON.stringify(found.state), found.row.id, user, found.row.revision).run();
    if (!Number(saved.meta?.changes || 0)) return reply({ error: 'revision_conflict' }, 409);
    await db.prepare('INSERT INTO slm_assessment_v2_audio_grants(id,attempt_id,user_id,word_id,expires_at,created_at) VALUES(?,?,?,?,?,?)').bind(grant, found.row.id, user, body.word_id, at + 30, at).run();
      return reply({ url: `/api/v1/slm/audio/${found.row.level}/${encodeURIComponent(body.word_id)}?grant=${encodeURIComponent(grant)}`, playback_speed: 1, authorized_plays: count + 1, remaining: 1 });
  }
  if (request.method === 'PUT' && url.pathname === '/api/v1/slm/assessment-v2') {
    if (!csrfOk(request, current)) return reply({ error: 'csrf_failed' }, 403);
    const parsed = await readBoundedJson(request, 240000); if (parsed.tooLarge) return reply({ error: 'payload_too_large' }, 413);
    const body = parsed.value, found = body && await loadAttempt(db, body.attempt_id, user, ['in_progress']);
    if (!found) return reply({ error: 'assessment_unavailable' }, 404);
    if (Number(found.row.revision) !== body.expected_revision) return reply({ error: 'revision_conflict' }, 409);
    if (!V2_SECTIONS.includes(body.section) || body.section !== found.row.section || typeof body.word_id !== 'string') return reply({ error: 'invalid_answer' }, 422);
    const sectionQuestions = found.state.questions[body.section];
    const question = sectionQuestions[Number(found.row.question_position)];
    if (question?.word_id !== body.word_id) return reply({ error: 'question_out_of_order' }, 409);
    if (body.section === 'independent_writing') {
      if (!body.answer?.cells || !validWritingCells(body.answer.cells)) return reply({ error: 'invalid_handwriting' }, 422);
      found.state.answers[body.section][body.word_id] = { cells: body.answer.cells };
    } else {
      if (!Number.isInteger(body.answer) || body.answer < 0 || body.answer >= question.options.length) return reply({ error: 'invalid_answer' }, 422);
      if (body.section === 'listening' && Number(found.state.playback_counts[body.word_id]) < 1) return reply({ error: 'audio_play_required' }, 409);
      found.state.answers[body.section][body.word_id] = body.answer;
    }
    if (body.section === 'listening') question.authorized_plays = Number(found.state.playback_counts[body.word_id]);
    const lastInSection = Number(found.row.question_position) + 1 >= sectionQuestions.length;
    const sectionIndex = V2_SECTIONS.indexOf(body.section);
    const nextSection = lastInSection && sectionIndex < V2_SECTIONS.length - 1 ? V2_SECTIONS[sectionIndex + 1] : body.section;
    const nextPosition = lastInSection && sectionIndex < V2_SECTIONS.length - 1 ? 0 : Number(found.row.question_position) + 1;
    const saved = await db.prepare('UPDATE slm_assessment_v2_attempts SET state_json=?,section=?,question_position=?,revision=revision+1 WHERE id=? AND user_id=? AND status=\'in_progress\' AND revision=?').bind(JSON.stringify(found.state), nextSection, nextPosition, found.row.id, user, body.expected_revision).run();
    if (!Number(saved.meta?.changes || 0)) return reply({ error: 'revision_conflict' }, 409);
    const latest = await db.prepare('SELECT * FROM slm_assessment_v2_attempts WHERE id=? AND user_id=?').bind(found.row.id, user).first();
    return reply(publicAttempt(latest, found.state));
  }
  if (request.method === 'POST' && url.pathname === '/api/v1/slm/assessment-v2/submit') {
    if (!csrfOk(request, current)) return reply({ error: 'csrf_failed' }, 403);
    const parsed = await readBoundedJson(request, 2048); if (parsed.tooLarge) return reply({ error: 'payload_too_large' }, 413);
    const body = parsed.value, found = body && await loadAttempt(db, body.attempt_id, user);
    if (!found) return reply({ error: 'assessment_unavailable' }, 404);
    if (found.row.status === 'submitted') return reply({ ...publicAttempt(found.row, found.state), duplicate: true });
    if (found.row.section !== 'listening' || Number(found.row.question_position) < found.state.questions.listening.length
      || V2_SECTIONS.some(section => !found.state.questions[section]?.length || found.state.questions[section].some(question => !Object.hasOwn(found.state.answers[section] || {}, question.word_id)))) return reply({ error: 'assessment_incomplete' }, 409);
    for (const question of found.state.questions.listening) question.authorized_plays = Number(found.state.playback_counts[question.word_id] || 0);
    const score = scoreFourPart(found.state.questions, found.state.answers, found.row.kind), passed = score.passed_words >= score.required, at = now();
    const result = { ...score, passed, completed_at: at };
    found.state.result = result;
    const saved = await db.prepare("UPDATE slm_assessment_v2_attempts SET state_json=?,status='submitted',passed=?,submitted_at=?,revision=revision+1 WHERE id=? AND user_id=? AND status='in_progress'").bind(JSON.stringify(found.state), Number(passed), at, found.row.id, user).run();
    if (!Number(saved.meta?.changes || 0)) {
      const latest = await loadAttempt(db, found.row.id, user, ['submitted']);
      return latest ? reply({ ...publicAttempt(latest.row, latest.state), duplicate: true }) : reply({ error: 'assessment_already_submitted' }, 409);
    }
    if (found.row.kind === 'initial' && passed && found.row.lesson_id) await db.prepare('INSERT OR IGNORE INTO slm_assessment_v2_retention_schedules(user_id,level,lesson_id,initial_attempt_id,first_passed_at,eligible_at) VALUES(?,?,?,?,?,?)').bind(user, found.row.level, found.row.lesson_id, found.row.id, at, at + 604800).run();
    if (found.row.kind === 'delayed') {
      if (passed) await db.prepare("UPDATE slm_assessment_v2_retention_schedules SET status='completed' WHERE delayed_attempt_id=? AND user_id=?").bind(found.row.id, user).run();
      else await db.prepare("UPDATE slm_assessment_v2_retention_schedules SET status='scheduled',delayed_attempt_id=NULL WHERE delayed_attempt_id=? AND user_id=? AND status='in_progress'").bind(found.row.id, user).run();
    }
    const latest = await db.prepare('SELECT * FROM slm_assessment_v2_attempts WHERE id=? AND user_id=?').bind(found.row.id, user).first();
    return reply(publicAttempt(latest, found.state));
  }
  return reply({ error: 'not_found' }, 404);
}

export async function handleSlmAudio(request, env, current, url) {
  const character = await handleDerivedCharacter(request, env, current, url);
  if (character) return character;
  if (!url.pathname.startsWith('/api/v1/slm/audio')) return null;
  const bucket = audioBucket(env);
  const isManifest = request.method === 'GET' && url.pathname === '/api/v1/slm/audio-manifest';
  const audioPath = /^\/api\/v1\/slm\/audio\/[1-4]\/(?:WORD-\d{6}|BOOKVOC-HSK[1-4]-[a-f0-9]{12}|BOOKVOC-[a-f0-9]{24})$/.test(url.pathname);
  const hasGrant = url.searchParams.has('grant');
  const gradedAccess = env.AUDIO_ENABLED === 'true' && env.LISTENING_ENABLED === 'true'
    && env.SLM_AUDIO_ENABLED === 'true' && Boolean(bucket);
  const practiceAccess = env.AUDIO_PRACTICE_PLAYBACK_ENABLED === 'true' && !hasGrant
    && (isManifest || audioPath) && Boolean(practiceAudioBinding(env)) && Boolean(bucket);
  if (!gradedAccess && !practiceAccess) return reply({ error: 'audio_unavailable' }, 404);
  if (!current.row.verified_at) return reply({ error: 'email_not_verified' }, 403);
  const db = env.DB, user = current.row.id;
  if (isManifest) {
    const level = Number(url.searchParams.get('level')), lessonId = url.searchParams.get('lesson_id');
    const wordId = url.searchParams.get('word_id');
    const maxLevel = practiceAccess ? 4 : Math.min(4, Number(current.row.hsk_level) || 1);
    if (!Number.isInteger(level) || level < 1 || level > maxLevel) return reply({ error: 'audio_unavailable' }, 404);
    let ids;
    if (wordId && /^(?:WORD-\d{6}|BOOKVOC-HSK[1-4]-[a-f0-9]{12}|BOOKVOC-[a-f0-9]{24})$/.test(wordId) && !lessonId) {
      const membership = await db.prepare('SELECT 1 AS ok FROM slm_curriculum_memberships WHERE level=? AND word_id=?').bind(level, wordId).first();
      if (!membership) return reply({ error: 'audio_unavailable' }, 404);
      ids = [wordId];
    } else {
      if (!/^hsk-[1-4]-(?:lesson|v2-lesson)-\d{3}$/.test(lessonId || '')) return reply({ error: 'audio_unavailable' }, 404);
      const members = await db.prepare('SELECT word_id FROM slm_lesson_words WHERE level=? AND lesson_id=? ORDER BY ordinal LIMIT 12').bind(level, lessonId).all();
      ids = (members.results || []).map(row => row.word_id);
      if (ids.length < 9 || ids.length > 11) return reply({ error: 'audio_unavailable' }, 404);
    }
    const binding = practiceAccess ? practiceAudioBinding(env) : null;
    const assets = practiceAccess ? await practiceAudioRows(db, level, ids, binding) : await audioRows(db, level, ids);
    const allowed = practiceAccess
      ? assets.filter(row => practiceManifestEntryIsValid(row, level, row.word_id, env))
      : assets.filter(row => manifestEntryIsValid(row, level, row.word_id));
    const derived = practiceAccess && env.AUDIO_PRACTICE_DERIVED_PLAYBACK_ENABLED === 'true' ? await derivedWordRows(db, level, ids) : [];
    const existing = new Set(allowed.map(row => row.word_id));
    return reply({ schema_version: 1, entries: [
      ...allowed.map(row => ({ word_id: row.word_id, language: row.language, pronunciation_type: row.pronunciation_type, sha256: row.content_sha256, bytes: Number(row.byte_length), media_type: row.media_type, url: `/api/v1/slm/audio/${level}/${row.word_id}` })),
      ...derived.filter(row => !existing.has(row.word_id)).map(row => ({ word_id: row.word_id, language: 'zh', pronunciation_type: 'lexical', sha256: row.content_sha256, bytes: Number(row.byte_length), media_type: 'audio/wav', url: `/api/v1/slm/audio/${level}/${row.word_id}` }))
    ] });
  }
  const match = url.pathname.match(/^\/api\/v1\/slm\/audio\/([1-4])\/(WORD-\d{6}|BOOKVOC-HSK[1-4]-[a-f0-9]{12}|BOOKVOC-[a-f0-9]{24})$/);
  if (request.method !== 'GET' || !match) return reply({ error: 'not_found' }, 404);
  const level = Number(match[1]), wordId = match[2], grantId = url.searchParams.get('grant');
  if (grantId) {
    if (!gradedAccess) return reply({ error: 'audio_grant_unavailable' }, 404);
    const grant = await db.prepare('SELECT g.*,a.level FROM slm_assessment_v2_audio_grants g JOIN slm_assessment_v2_attempts a ON a.id=g.attempt_id WHERE g.id=? AND g.user_id=? AND g.word_id=? AND g.expires_at>? AND g.fetched_at IS NULL AND a.status=\'in_progress\'').bind(grantId, user, wordId, now()).first();
    if (!grant) return reply({ error: 'audio_grant_unavailable' }, 404);
    if (Number(grant.level) !== level) return reply({ error: 'audio_grant_unavailable' }, 404);
    const used = await db.prepare('UPDATE slm_assessment_v2_audio_grants SET fetched_at=? WHERE id=? AND user_id=? AND fetched_at IS NULL AND expires_at>?').bind(now(), grantId, user, now()).run();
    if (!Number(used.meta?.changes || 0)) return reply({ error: 'audio_grant_unavailable' }, 404);
  } else {
    if (!practiceAccess && level > Math.min(4, Number(current.row.hsk_level) || 1)) return reply({ error: 'audio_unavailable' }, 404);
    const member = await db.prepare('SELECT 1 AS ok FROM slm_curriculum_memberships WHERE level=? AND word_id=?').bind(level, wordId).first();
    if (!member) return reply({ error: 'audio_unavailable' }, 404);
  }
  const asset = practiceAccess
    ? await db.prepare(`SELECT * FROM slm_audio_assets WHERE level=? AND word_id=? AND status='published'
      AND release_scope='non_graded_practice' AND pronunciation_verified=0`).bind(level, wordId).first()
    : await db.prepare(grantId
      ? "SELECT * FROM slm_audio_assets WHERE level=? AND word_id=? AND status='published' AND release_scope='graded' AND pronunciation_verified=1"
      : "SELECT * FROM slm_audio_assets WHERE level=? AND word_id=? AND status='published'").bind(level, wordId).first();
  const derived = !asset && practiceAccess && !grantId && env.AUDIO_PRACTICE_DERIVED_PLAYBACK_ENABLED === 'true' ? (await derivedWordRows(db, level, [wordId]))[0] : null;
  if (derived) {
    const at = now();
    const logged = await db.prepare(`INSERT INTO slm_audio_access_log(id,user_id,level,word_id,requested_at)
      SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM slm_audio_access_log WHERE user_id=? AND requested_at>?) < 50`)
      .bind(randomId(), user, level, wordId, at, user, at - 3600).run();
    if (!Number(logged.meta?.changes || 0)) return reply({ error: 'audio_rate_limited' }, 429);
    return await serveDerivedAudio(request, bucket, derived) || reply({ error: 'audio_unavailable' }, 404);
  }
  if (practiceAccess ? !practiceManifestEntryIsValid(asset, level, wordId, env)
    : grantId ? !gradedAssessmentAudioIsValid(asset, level, wordId) : !manifestEntryIsValid(asset, level, wordId)) return reply({ error: 'audio_unavailable' }, 404);
  if (!grantId) {
    const at = now();
    const logged = await db.prepare(`INSERT INTO slm_audio_access_log(id,user_id,level,word_id,requested_at)
      SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM slm_audio_access_log WHERE user_id=? AND requested_at>?) < 50`)
      .bind(randomId(), user, level, wordId, at, user, at - 3600).run();
    if (!Number(logged.meta?.changes || 0)) return reply({ error: 'audio_rate_limited' }, 429);
  }
  try {
    const response = await serveManifestAudio(request, bucket, asset);
    if (!response) return reply({ error: 'audio_unavailable' }, 404);
    return response;
  } catch { return reply({ error: 'audio_unavailable' }, 503); }
}
