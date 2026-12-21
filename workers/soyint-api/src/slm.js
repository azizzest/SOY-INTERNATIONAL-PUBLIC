import { learnerProgressCount } from './slm-progress-count.js';
import { handleListeningPractice } from './listening-practice.js';
import { issueWritingChallenge } from './slm-progression.js';
import { practiceReceipts, writePractice } from './slm-writing-practice.js';
import { handleSlmAssessment } from './slm-assessments.js';
import { handleSlmFinalExam } from './slm-final-exams.js';
import { handleSlmAudio, handleSlmV2Assessment } from './slm-audio-assessments-v2.js';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', vary: 'Cookie', 'x-content-type-options': 'nosniff' } });
const validLevel = (level, max) => Number.isInteger(level) && level >= 1 && level <= max;

function safeJson(value, maxBytes = 16000) {
  const serialized = JSON.stringify(value);
  if (typeof serialized !== 'string' || new TextEncoder().encode(serialized).length > maxBytes) return null;
  return serialized;
}
async function boundedJson(request, limit = 24000) {
  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > limit) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } catch { return null; }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return null; }
}

// Called only after the server-side initial assessment grader has persisted a passing result.
export async function persistInitialPass(db, attemptId, at) {
  const attempt = await db.prepare("SELECT id,user_id,level,lesson_id,kind,status,passed,submitted_at FROM slm_assessment_attempts WHERE id=?").bind(attemptId).first();
  if (!attempt || attempt.kind !== 'initial' || attempt.status !== 'submitted' || Number(attempt.passed) !== 1 || !attempt.lesson_id) return false;
  const passedAt = Number(attempt.submitted_at);
  if (!Number.isInteger(passedAt) || (at != null && Number(at) !== passedAt)) return false;
  await db.prepare(`INSERT OR IGNORE INTO slm_retention_schedules(user_id,level,lesson_id,initial_attempt_id,first_passed_at,eligible_at)
    VALUES(?,?,?,?,?,?)`).bind(attempt.user_id, attempt.level, attempt.lesson_id, attempt.id, passedAt, passedAt + 604800).run();
  return true;
}

function validDelayedSections(sections, assembly) {
  return sections.size === 3 && sections.has('hanzi_translation') && sections.has('pinyin_hanzi') && (assembly ? sections.has('character_assembly') : sections.has('independent_writing'));
}

// Called only after all three delayed sections have been graded server-side.
export async function persistDelayedResults(db, attemptId, results, at) {
  const attempt = await db.prepare("SELECT id,user_id,level,lesson_id,kind,status,passed,result_json,progression_version FROM slm_assessment_attempts WHERE id=?").bind(attemptId).first();
  if (!attempt || attempt.kind !== 'delayed' || attempt.status !== 'submitted') return false;
  const prepare=sql=>db.prepare(attempt.progression_version===1?sql:sql.replaceAll('slm_verified_retention_schedules','slm_retention_schedules'));
  let snapshot;
  try { snapshot=JSON.parse(attempt.result_json || '{}'); } catch { throw new Error('invalid_delayed_results'); }
  if (!snapshot.questions || !Array.isArray(results) || !results.length) throw new Error('invalid_delayed_results');
  const assembly=Array.isArray(snapshot.questions.character_assembly);
  // Validate all sections before claiming or changing the schedule.
  for(const item of results){
    if(!item || typeof item.word_id!=='string' || !Array.isArray(item.sections) ||
      !validDelayedSections(new Set(item.sections.map(section=>section?.section)),assembly) ||
      item.sections.some(section=>!section || typeof section.passed!=='boolean')) throw new Error('invalid_delayed_results');
  }
  const schedule = await prepare(`SELECT status,eligible_at,delayed_attempt_id FROM slm_verified_retention_schedules
    WHERE user_id=? AND level=? AND lesson_id=?`).bind(attempt.user_id,attempt.level,attempt.lesson_id).first();
  if (!schedule || Number(schedule.eligible_at) > at) return false;
  // A submitted attempt already has its three section results persisted in the
  // same batch as submission. Never let a duplicate submission from an older
  // failed attempt reclaim the schedule after a retry has started or passed.
  if (schedule.delayed_attempt_id !== attemptId) {
    const saved = await prepare('SELECT COUNT(*) AS n FROM slm_assessment_word_results WHERE attempt_id=?').bind(attemptId).first();
    if (Number(saved?.n) >= results.length * 3) return false;
  }
  let claimed = {meta:{changes:0}};
  if(schedule.status==='scheduled'&&!schedule.delayed_attempt_id){
    claimed=await prepare("UPDATE slm_verified_retention_schedules SET status='in_progress',delayed_attempt_id=? WHERE user_id=? AND level=? AND lesson_id=? AND eligible_at<=? AND status='scheduled' AND delayed_attempt_id IS NULL").bind(attemptId,attempt.user_id,attempt.level,attempt.lesson_id,at).run();
    if(!Number(claimed.meta?.changes||0))return false;
  } else if(schedule.status!=='in_progress'||schedule.delayed_attempt_id!==attemptId)return false;
  if (!Array.isArray(results) || !results.length) throw new Error('invalid_delayed_results');
  const seenWords = new Set();
  for (const item of results) {
    if (!item || typeof item.word_id !== 'string' || seenWords.has(item.word_id) || !Array.isArray(item.sections) || item.sections.length !== 3) throw new Error('invalid_delayed_results');
    seenWords.add(item.word_id);
    const sections = new Set(item.sections.map(section => section.section));
    if (!validDelayedSections(sections,assembly) || item.sections.some(section => typeof section.passed !== 'boolean')) throw new Error('invalid_delayed_results');
    const membership = await prepare('SELECT 1 AS ok FROM slm_curriculum_memberships WHERE level=? AND word_id=?').bind(attempt.level,item.word_id).first();
    if (!membership) throw new Error('invalid_delayed_results');
  }
  const statements = [];
  for (const item of results) {
    for (const section of item.sections) {
      statements.push(prepare(`INSERT INTO slm_assessment_word_results(attempt_id,word_id,section,passed,result_json) VALUES(?,?,?,?,?)
        ON CONFLICT(attempt_id,word_id,section) DO NOTHING`).bind(attemptId, item.word_id, section.section, section.passed ? 1 : 0, null));
    }
    const passed = item.sections.every(section => section.passed);
    const state = passed ? 'MASTERED' : 'NEEDS_REVIEW';
    statements.push(prepare(`INSERT INTO slm_vocabulary_progress(user_id,level,word_id,state,revision,updated_at)
      SELECT ?,?,?,?,1,? WHERE EXISTS(SELECT 1 FROM slm_verified_retention_schedules WHERE user_id=? AND level=? AND lesson_id=? AND status='in_progress' AND delayed_attempt_id=?)
      ON CONFLICT(user_id,level,word_id) DO UPDATE SET state=excluded.state,revision=slm_vocabulary_progress.revision+1,updated_at=excluded.updated_at`)
      .bind(attempt.user_id, attempt.level, item.word_id, state, at,attempt.user_id,attempt.level,attempt.lesson_id,attemptId));
    if (!passed) statements.push(prepare(`INSERT INTO slm_recovery_pool(user_id,level,word_id,added_at)
      SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM slm_verified_retention_schedules WHERE user_id=? AND level=? AND lesson_id=? AND status='in_progress' AND delayed_attempt_id=?)
      ON CONFLICT(user_id,level,word_id) DO NOTHING`).bind(attempt.user_id, attempt.level, item.word_id, at,attempt.user_id,attempt.level,attempt.lesson_id,attemptId));
    else statements.push(prepare('DELETE FROM slm_recovery_pool WHERE user_id=? AND level=? AND word_id=?').bind(attempt.user_id, attempt.level, item.word_id));
  }
  // Keep the schedule open for an immediate retry after aggregate failure. The
  // latest attempt owns the schedule claim; all attempt rows remain immutable
  // history and per-word progress/pool updates are idempotent.
  if (Number(attempt.passed) === 1) {
    statements.push(prepare("UPDATE slm_verified_retention_schedules SET status='completed' WHERE user_id=? AND level=? AND lesson_id=? AND delayed_attempt_id=? AND status='in_progress'").bind(attempt.user_id,attempt.level,attempt.lesson_id,attemptId));
  } else {
    statements.push(prepare("UPDATE slm_verified_retention_schedules SET status='scheduled',delayed_attempt_id=NULL WHERE user_id=? AND level=? AND lesson_id=? AND delayed_attempt_id=? AND status='in_progress'").bind(attempt.user_id,attempt.level,attempt.lesson_id,attemptId));
  }
  try { await db.batch(statements); }
  catch (error) {
    if (Number(claimed.meta?.changes || 0)) await prepare("UPDATE slm_verified_retention_schedules SET status='scheduled',delayed_attempt_id=NULL WHERE user_id=? AND level=? AND lesson_id=? AND delayed_attempt_id=? AND status='in_progress'").bind(attempt.user_id,attempt.level,attempt.lesson_id,attemptId).run();
    throw error;
  }
  return true;
}

function allowedLearnerLevel(current, level) {
  // Current public curriculum is HSK 1–4. SLM stores 1–6 but 5–6 remain unpublished.
  return validLevel(level, Math.min(4, Number(current.row.hsk_level) || 1));
}

async function regularLessonsComplete(db,userId,level,progressionEnabled){
  if(!progressionEnabled)return false;
  // Sparse histories start from the learner's sessions. For long histories,
  // probe each lesson instead so repeated sessions cannot cause an unbounded scan.
  const counts=await db.prepare(`SELECT
    COALESCE((SELECT lesson_count FROM slm_regular_lesson_counts WHERE level=?),0) AS total,
    CASE WHEN (SELECT COUNT(*) FROM (SELECT 1 FROM slm_learning_sessions INDEXED BY slm_sessions_lesson_completion_idx
      WHERE user_id=? AND level=? LIMIT 16)) < 16 THEN
    (SELECT COUNT(DISTINCT s.lesson_id) FROM slm_learning_sessions s INDEXED BY slm_sessions_lesson_completion_idx
      CROSS JOIN slm_lessons l ON l.level=s.level AND l.lesson_id=s.lesson_id
      WHERE s.user_id=? AND s.level=? AND s.status='completed' AND l.is_recovery=0
        AND EXISTS(SELECT 1 FROM json_each(s.answers_json) WHERE json_extract(value,'$.phase')='complete'))
    ELSE (SELECT SUM(CASE WHEN EXISTS(SELECT 1 FROM slm_learning_sessions s WHERE s.user_id=? AND s.level=l.level
      AND s.lesson_id=l.lesson_id AND s.status='completed' AND EXISTS(SELECT 1 FROM json_each(s.answers_json)
      WHERE json_extract(value,'$.phase')='complete')) THEN 1 ELSE 0 END)
      FROM slm_lessons l WHERE l.level=? AND l.is_recovery=0) END AS done`)
    .bind(level,userId,level,userId,level,userId,level).first();
  return Number(counts?.total)>0&&Number(counts?.done)===Number(counts?.total);
}

async function eligibleRecoveryWords(db,userId,level){
  const rows=await db.prepare(`SELECT p.word_id,p.added_at,m.public_payload_json
    FROM slm_recovery_pool p JOIN slm_curriculum_memberships m ON m.level=p.level AND m.word_id=p.word_id
    WHERE p.user_id=? AND p.level=? AND m.public_payload_json IS NOT NULL
      AND (p.last_recovery_lesson_id IS NULL OR EXISTS(
        SELECT 1 FROM slm_recovery_lessons previous WHERE previous.id=p.last_recovery_lesson_id AND previous.user_id=p.user_id AND previous.level=p.level AND previous.status='completed'
          AND (EXISTS(SELECT 1 FROM slm_assessment_attempts a WHERE a.user_id=p.user_id AND a.level=p.level AND a.lesson_id=previous.id AND a.kind='initial' AND a.status='submitted' AND a.passed=0)
            OR EXISTS(SELECT 1 FROM slm_verified_retention_schedules rs WHERE rs.user_id=p.user_id AND rs.level=p.level AND rs.lesson_id=previous.id AND rs.status='completed'))))
    ORDER BY p.added_at,p.word_id`).bind(userId,level).all();
  return rows.results||[];
}

async function recoveryStatus(db,userId,level,progressionEnabled=false){
  const [eligible,complete,active,retention]=await Promise.all([
    eligibleRecoveryWords(db,userId,level),regularLessonsComplete(db,userId,level,progressionEnabled),
    db.prepare("SELECT id AS lesson_id,status FROM slm_recovery_lessons WHERE user_id=? AND level=? AND status IN ('available','in_progress') LIMIT 1").bind(userId,level).first(),
    db.prepare(`SELECT r.id AS lesson_id,r.status,a.id AS attempt_id FROM slm_verified_retention_schedules s JOIN slm_recovery_lessons r ON r.id=s.lesson_id AND r.user_id=s.user_id AND r.level=s.level LEFT JOIN slm_assessment_attempts a ON a.id=s.delayed_attempt_id WHERE s.user_id=? AND s.level=? AND s.eligible_at<=? AND s.status IN ('scheduled','in_progress') ORDER BY s.eligible_at`).bind(userId,level,Math.floor(Date.now()/1000)).all()
  ]);
  return {eligible_count:eligible.length,regular_lessons_complete:complete,can_generate:!active&&(eligible.length>=10||(complete&&eligible.length>0)),active:active||null,retention:retention.results||[]};
}

async function generateRecoveryLesson(db,userId,level,progressionEnabled){
  const state=await recoveryStatus(db,userId,level,progressionEnabled);
  if(state.active)return {existing:true,lesson_id:state.active.lesson_id};
  if(!state.can_generate)return null;
  const candidates=await eligibleRecoveryWords(db,userId,level),count=candidates.length>=10?10:Math.min(9,candidates.length),selected=candidates.slice(0,count);
  if(!count)return null;
  const lessonId=`recovery-${crypto.randomUUID()}`,at=Math.floor(Date.now()/1000),max=await db.prepare('SELECT COALESCE(MAX(ordinal),-1)+1 AS ordinal FROM slm_lessons WHERE level=?').bind(level).first(),ordinal=Number(max?.ordinal)||0;
  const titles={en:'Recovery lesson',ru:'Урок повторения',tg:'Дарси барқарорсозӣ'};
  const statements=[
    db.prepare("INSERT INTO slm_recovery_lessons(id,user_id,level,status,created_at) VALUES(?,?,?,'in_progress',?)").bind(lessonId,userId,level,at),
    db.prepare('INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg,is_recovery) VALUES(?,?,?,?,?,?,1)').bind(level,lessonId,ordinal,titles.en,titles.ru,titles.tg),
  ];
  selected.forEach((row,index)=>{
    statements.push(db.prepare('INSERT INTO slm_lesson_words(level,lesson_id,word_id,ordinal) VALUES(?,?,?,?)').bind(level,lessonId,row.word_id,index));
    statements.push(db.prepare('INSERT INTO slm_recovery_lesson_words(recovery_lesson_id,user_id,level,word_id) VALUES(?,?,?,?)').bind(lessonId,userId,level,row.word_id));
    statements.push(db.prepare('UPDATE slm_recovery_pool SET last_recovery_lesson_id=? WHERE user_id=? AND level=? AND word_id=?').bind(lessonId,userId,level,row.word_id));
  });
  try{await db.batch(statements);return {existing:false,lesson_id:lessonId,word_count:count};}
  catch(error){const active=await db.prepare("SELECT id AS lesson_id FROM slm_recovery_lessons WHERE user_id=? AND level=? AND status IN ('available','in_progress') LIMIT 1").bind(userId,level).first();if(active)return {existing:true,lesson_id:active.lesson_id};throw error;}
}

export async function handleSlmApi(request, env, current, url) {
  if (!url.pathname.startsWith('/api/v1/slm/')) return null;
  if (!current.row.verified_at) return json({ error: 'email_not_verified' }, 403);
  const db = env.DB, userId = current.row.id;
  const v2 = await handleSlmV2Assessment(request, env, current, url); if (v2) return v2;
  const listening = await handleListeningPractice(request, env, current, url); if (listening) return listening;
  const audio = await handleSlmAudio(request, env, current, url); if (audio) return audio;
  if(url.pathname.startsWith('/api/v1/slm/assessment'))return handleSlmAssessment(request,env,current,url);
  const finalExam=await handleSlmFinalExam(request,env,current,url);if(finalExam)return finalExam;

  if(url.pathname==='/api/v1/slm/retention'&&request.method==='GET'){
    const level=Number(url.searchParams.get('level'));if(!allowedLearnerLevel(current,level))return json({error:'curriculum_unavailable'},404);
    const now=Math.floor(Date.now()/1000),rows=await db.prepare("SELECT lesson_id,status,delayed_attempt_id AS attempt_id FROM slm_verified_retention_schedules WHERE user_id=? AND level=? AND eligible_at<=? AND status IN ('scheduled','in_progress') ORDER BY eligible_at,lesson_id").bind(userId,level,now).all();
    return json({available:rows.results||[]});
  }

  if(url.pathname==='/api/v1/slm/recovery'&&request.method==='GET'){
    const level=Number(url.searchParams.get('level'));if(!allowedLearnerLevel(current,level))return json({error:'curriculum_unavailable'},404);
    return json(await recoveryStatus(db,userId,level,env.SLM_NON_REPLAYABLE_PROGRESS_ENABLED==='true'));
  }
  if(url.pathname==='/api/v1/slm/recovery/assignments'&&request.method==='POST'){
    if(request.headers.get('X-CSRF-Token')!==current.row.csrf_token)return json({error:'csrf_failed'},403);
    const body=await boundedJson(request,4000),level=Number(body?.level);if(!body||!allowedLearnerLevel(current,level))return json({error:'invalid_recovery_request'},422);
    const assignment=await generateRecoveryLesson(db,userId,level,env.SLM_NON_REPLAYABLE_PROGRESS_ENABLED==='true');if(!assignment)return json({error:'recovery_not_available'},409);
    return json(assignment,assignment.existing?200:201);
  }
  const recoveryWordsMatch=url.pathname.match(/^\/api\/v1\/slm\/recovery\/assignments\/(recovery-[a-zA-Z0-9-]+)$/);
  if(recoveryWordsMatch&&request.method==='GET'){
    const lessonId=recoveryWordsMatch[1],level=Number(url.searchParams.get('level'));if(!allowedLearnerLevel(current,level))return json({error:'curriculum_unavailable'},404);
    const assignment=await db.prepare("SELECT id,status FROM slm_recovery_lessons WHERE id=? AND user_id=? AND level=? AND status IN ('available','in_progress','completed')").bind(lessonId,userId,level).first();if(!assignment)return json({error:'recovery_unavailable'},404);
    const rows=await db.prepare('SELECT w.word_id,m.public_payload_json FROM slm_lesson_words w JOIN slm_curriculum_memberships m ON m.level=w.level AND m.word_id=w.word_id WHERE w.level=? AND w.lesson_id=? ORDER BY w.ordinal').bind(level,lessonId).all();
    if(!rows.results?.length||rows.results.some(row=>!row.public_payload_json))return json({error:'recovery_unavailable'},404);
    return json({lesson:{lesson_id:lessonId,status:assignment.status,title:{en:'Recovery lesson',ru:'Урок повторения',tg:'Дарси барқарорсозӣ'},word_ids:rows.results.map(row=>row.word_id)},records:rows.results.map(row=>({word_id:row.word_id,...JSON.parse(row.public_payload_json)}))});
  }

  if (url.pathname === '/api/v1/slm/lesson-words' && request.method === 'GET') {
    const level = Number(url.searchParams.get('level'));
    const lessonId = url.searchParams.get('lesson_id') || '';
    const practiceLevel = env.LISTENING_PRACTICE_ENABLED === 'true'
      && Number.isInteger(level) && level >= 1 && level <= 4;
    if ((!allowedLearnerLevel(current, level) && !practiceLevel)
      || !new RegExp('^hsk-' + level + '-(?:lesson|v2-lesson)-[0-9]{3}$').test(lessonId)) {
      return json({ error: 'curriculum_unavailable' }, 404);
    }
    const rows = await db.prepare(`SELECT m.public_payload_json
      FROM slm_lesson_words AS w
      JOIN slm_curriculum_memberships AS m ON m.level=w.level AND m.word_id=w.word_id
      WHERE w.level=? AND w.lesson_id=? ORDER BY w.ordinal`).bind(level, lessonId).all();
    if (rows.results.length < 9 || rows.results.length > 11 || rows.results.some(row => !row.public_payload_json)) {
      return json({ error: 'lesson_unavailable' }, 404);
    }
    return json({ records: rows.results.map(row => JSON.parse(row.public_payload_json)) });
  }

  if (url.pathname === '/api/v1/slm/progress/summary' && request.method === 'GET') {
    const level = Number(url.searchParams.get('level'));
    if (!allowedLearnerLevel(current, level)) return json({ error: 'curriculum_unavailable' }, 404);
    return json({ count: await learnerProgressCount(db, userId, level) });
  }
  if (url.pathname === '/api/v1/slm/progress/page' && request.method === 'GET') {
    const level = Number(url.searchParams.get('level'));
    const cursor = url.searchParams.get('cursor') || '';
    if (!allowedLearnerLevel(current, level) || cursor.length > 128 || /[\x00-\x1f]/.test(cursor)) {
      return json({ error: 'invalid_progress_page' }, 400);
    }
    // The primary key (user_id, level, word_id) supports this bounded keyset lookup.
    const rows = await db.prepare('SELECT level,word_id,state,revision,updated_at FROM slm_vocabulary_progress WHERE user_id=? AND level=? AND word_id>? ORDER BY word_id LIMIT 51')
      .bind(userId, level, cursor).all();
    const progress = (rows.results || []).slice(0, 50);
    return json({ progress, next_cursor: rows.results.length > 50 ? progress[49].word_id : null });
  }
  if (url.pathname === '/api/v1/slm/progress' && request.method === 'GET') {
    const level = Number(url.searchParams.get('level'));
    if (!allowedLearnerLevel(current, level)) return json({ error: 'curriculum_unavailable' }, 404);
    const rows = await db.prepare('SELECT level,word_id,state,revision,updated_at FROM slm_vocabulary_progress WHERE user_id=? AND level=? ORDER BY word_id').bind(userId, level).all();
    return json({ progress: rows.results || [] });
  }
  if (url.pathname === '/api/v1/slm/progress' && request.method === 'PUT') {
    if (request.headers.get('X-CSRF-Token') !== current.row.csrf_token) return json({ error: 'csrf_failed' }, 403);
    const body = await boundedJson(request, 4000);
    if (!body || !allowedLearnerLevel(current, body.level) || typeof body.word_id !== 'string' || !['NOT_STARTED','LEARNING'].includes(body.state) || !Number.isInteger(body.expected_revision) || body.expected_revision < 0) return json({ error: 'invalid_progress' }, 422);
    const at = Math.floor(Date.now() / 1000);
    try {
      if (body.expected_revision === 0) {
        await db.prepare("INSERT INTO slm_vocabulary_progress(user_id,level,word_id,state,revision,updated_at) VALUES(?,?,?,'LEARNING',1,?)").bind(userId, body.level, body.word_id, at).run();
        return json({ ok: true, revision: 1, updated_at: at });
      }
      const result = await db.prepare("UPDATE slm_vocabulary_progress SET state='LEARNING',revision=revision+1,updated_at=? WHERE user_id=? AND level=? AND word_id=? AND revision=? AND state IN ('NOT_STARTED','LEARNING')").bind(at, userId, body.level, body.word_id, body.expected_revision).run();
      if (!Number(result.meta?.changes || 0)) return json({ error: 'revision_conflict' }, 409);
      return json({ ok: true, revision: body.expected_revision + 1, updated_at: at });
    } catch { return json({ error: 'revision_conflict' }, 409); }
  }
  if (url.pathname === '/api/v1/slm/sessions' && request.method === 'GET') {
    const maxLevel = Math.min(4, Number(current.row.hsk_level) || 1);
    const clientKey = url.searchParams.get('client_key');
    if (clientKey && !/^[a-zA-Z0-9_-]{8,100}$/.test(clientKey)) return json({ error: 'invalid_session_key' }, 422);
    const result = clientKey
      ? { results: [(await db.prepare("SELECT id,client_key,level,lesson_id,current_word_id,section,question_position,answers_json,status,revision,created_at,updated_at FROM slm_learning_sessions WHERE user_id=? AND client_key=? AND level<=? AND status IN ('in_progress','completed')").bind(userId,clientKey,maxLevel).first())].filter(Boolean) }
      : await db.prepare("SELECT id,client_key,level,lesson_id,current_word_id,section,question_position,answers_json,status,revision,created_at,updated_at FROM slm_learning_sessions WHERE user_id=? AND level<=? AND status='in_progress' ORDER BY updated_at DESC LIMIT 20").bind(userId,maxLevel).all();
    return json({ sessions: (result.results || []).map(row => ({ ...row, answers: JSON.parse(row.answers_json) })) });
  }
  if (url.pathname === '/api/v1/slm/sessions' && request.method === 'PUT') {
    if (request.headers.get('X-CSRF-Token') !== current.row.csrf_token) return json({ error: 'csrf_failed' }, 403);
    const body = await boundedJson(request, 200000);
    const answers = body && Array.isArray(body.answers) ? safeJson(body.answers, 190000) : null;
    if (!body || !allowedLearnerLevel(current, body.level) || typeof body.client_key !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(body.client_key) || typeof body.lesson_id !== 'string' || !Number.isInteger(body.expected_revision) || body.expected_revision < 0 || !answers || !Number.isInteger(body.question_position) || body.question_position < 0 || body.question_position > 1000 || (body.section != null && !['hanzi_translation','pinyin_hanzi','independent_writing'].includes(body.section)) || (body.current_word_id != null && typeof body.current_word_id !== 'string')) return json({ error: 'invalid_session' }, 422);
    if(body.lesson_id.startsWith('recovery-')){
      const assignment=await db.prepare("SELECT status FROM slm_recovery_lessons WHERE id=? AND user_id=? AND level=? AND status IN ('available','in_progress')").bind(body.lesson_id,userId,body.level).first();
      if(!assignment)return json({error:'recovery_unavailable'},404);
    }
    const completed = JSON.parse(answers).some(row=>row?.phase==='complete');
    const position = await db.prepare(`SELECT w.ordinal,m.public_payload_json FROM slm_lesson_words w
      JOIN slm_curriculum_memberships m ON m.level=w.level AND m.word_id=w.word_id
      WHERE w.level=? AND w.lesson_id=? AND w.word_id=?`).bind(body.level,body.lesson_id,body.current_word_id||null).first();
    if (!position?.public_payload_json) {
      const published = await db.prepare(`SELECT 1 AS ready FROM slm_lesson_words w
        JOIN slm_curriculum_memberships m ON m.level=w.level AND m.word_id=w.word_id
        WHERE w.level=? AND w.lesson_id=? AND m.public_payload_json IS NOT NULL LIMIT 1`)
        .bind(body.level,body.lesson_id).first();
      if (published) return json({error:'invalid_lesson_position'},422);
    }
    if (position?.public_payload_json) {
      const previous = body.expected_revision ? await db.prepare(`SELECT s.id,s.current_word_id,w.ordinal
        FROM slm_learning_sessions s LEFT JOIN slm_lesson_words w
          ON w.level=s.level AND w.lesson_id=s.lesson_id AND w.word_id=s.current_word_id
        WHERE s.user_id=? AND s.client_key=? AND s.level=? AND s.lesson_id=? AND s.revision=?`)
        .bind(userId,body.client_key,body.level,body.lesson_id,body.expected_revision).first() : null;
      if (!body.expected_revision && (position.ordinal!==0 || completed)) return json({error:'invalid_lesson_position'},422);
      if (body.expected_revision && !previous) return json({error:'revision_conflict'},409);
      const currentOrdinal = previous?.ordinal ?? 0;
      if (body.question_position !== position.ordinal || position.ordinal < currentOrdinal || position.ordinal > currentOrdinal+Number(Boolean(previous))) {
        return json({error:'invalid_lesson_position'},422);
      }
      if (position.ordinal>currentOrdinal || completed) {
        const receipts = previous ? await practiceReceipts(db,userId,previous.id,previous.current_word_id) : {};
        const completionReceipts = completed && previous && body.current_word_id !== previous.current_word_id
          ? await practiceReceipts(db,userId,previous.id,body.current_word_id) : receipts;
        const last = completed ? await db.prepare('SELECT MAX(ordinal) AS ordinal FROM slm_lesson_words WHERE level=? AND lesson_id=?')
          .bind(body.level,body.lesson_id).first() : null;
        if(completed && previous){
          const missing=await db.prepare(`SELECT 1 AS missing FROM slm_lesson_words w WHERE w.level=? AND w.lesson_id=?
            AND (SELECT COUNT(*) FROM slm_progression_events e WHERE e.session_id=? AND e.word_id=w.word_id AND e.stage IS NOT NULL)!=3 LIMIT 1`)
            .bind(body.level,body.lesson_id,previous.id).first();
          if(missing)return json({error:'writing_practice_required'},422);
        }
        if ((position.ordinal>currentOrdinal&&Number(receipts[previous.current_word_id]?.guided||0)<3)
          || (completed&&(position.ordinal!==last.ordinal||Number(completionReceipts[body.current_word_id]?.guided||0)<3))) {
          return json({error:'writing_practice_required'},422);
        }
      }
    }
    const at = Math.floor(Date.now() / 1000);
    try {
      if (body.expected_revision === 0) {
        const id = crypto.randomUUID();
        await db.prepare(`INSERT INTO slm_learning_sessions(id,user_id,client_key,level,lesson_id,current_word_id,section,question_position,answers_json,created_at,updated_at,progression_version)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,1)`).bind(id,userId,body.client_key,body.level,body.lesson_id,body.current_word_id || null,body.section || null,body.question_position,answers,at,at).run();
        return json({ ok: true, id, revision: 1, updated_at: at });
      }
      const update=db.prepare(`UPDATE slm_learning_sessions SET current_word_id=?,section=?,question_position=?,answers_json=?,status=CASE WHEN ? THEN 'completed' ELSE status END,revision=revision+1,updated_at=?
        WHERE user_id=? AND client_key=? AND level=? AND lesson_id=? AND revision=? AND status='in_progress'`).bind(body.current_word_id || null,body.section || null,body.question_position,answers,Number(completed),at,userId,body.client_key,body.level,body.lesson_id,body.expected_revision);
      const saved=completed&&body.lesson_id.startsWith('recovery-')?await db.batch([update,db.prepare("UPDATE slm_recovery_lessons SET status='completed',completed_at=? WHERE id=? AND user_id=? AND level=? AND status IN ('available','in_progress')").bind(at,body.lesson_id,userId,body.level)]):[await update.run()];
      if (!Number(saved[0]?.meta?.changes || 0)) return json({ error: 'revision_conflict' }, 409);
      return json({ ok: true, revision: body.expected_revision + 1, updated_at: at });
    } catch { return json({ error: 'invalid_session_or_revision_conflict' }, 409); }
  }
  if (url.pathname === '/api/v1/slm/writing-practice' && request.method === 'POST') {
    if (request.headers.get('X-CSRF-Token') !== current.row.csrf_token) return json({ error:'csrf_failed' },403);
    const body = await boundedJson(request, 200000);
    if (!body || !allowedLearnerLevel(current,body.level)) return json({ error:'invalid_writing_attempt' },422);
    if(body.action==='challenge')return issueWritingChallenge(db,userId,body,json);
    return writePractice(db,userId,body,json);
  }
  if (url.pathname === '/api/v1/slm/writing-practice' && request.method === 'GET') {
    const sessionId = url.searchParams.get('session_id');
    const row = await db.prepare("SELECT level FROM slm_learning_sessions WHERE id=? AND user_id=?").bind(sessionId,userId).first();
    if (!row || !allowedLearnerLevel(current,row.level)) return json({ error:'curriculum_unavailable' },404);
    const wordId = url.searchParams.get('word_id');
    if (wordId !== null && (wordId.length > 128 || !wordId)) return json({error:'invalid_word_id'},400);
    return json({ receipts:await practiceReceipts(db,userId,sessionId,wordId) });
  }
  if (url.pathname === '/api/v1/slm/writing-attempts' && request.method === 'POST') {
    if (request.headers.get('X-CSRF-Token') !== current.row.csrf_token) return json({ error: 'csrf_failed' }, 403);
    const body = await boundedJson(request, 24000);
    const input = body && safeJson(body.input, 16000);
    if (!body || !allowedLearnerLevel(current, body.level) || typeof body.word_id !== 'string' || !['guided','independent'].includes(body.mode) || typeof body.idempotency_key !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(body.idempotency_key) || !input || (body.session_id != null && typeof body.session_id !== 'string')) return json({ error: 'invalid_writing_attempt' }, 422);
    const existing = await db.prepare('SELECT id,input_json,mode,word_id,level FROM slm_writing_attempts WHERE user_id=? AND idempotency_key=?').bind(userId,body.idempotency_key).first();
    if (existing) return existing.input_json === input && existing.mode === body.mode && existing.word_id === body.word_id && Number(existing.level) === body.level ? json({ ok: true, id: existing.id, duplicate: true }) : json({ error: 'idempotency_conflict' }, 409);
    const sessionId = body.session_id || null;
    if (sessionId) {
      const ownedSession = await db.prepare("SELECT id FROM slm_learning_sessions WHERE id=? AND user_id=? AND level=? AND status='in_progress'").bind(sessionId,userId,body.level).first();
      if (!ownedSession) return json({ error: 'invalid_writing_attempt' }, 422);
    }
    const id = crypto.randomUUID(), at = Math.floor(Date.now() / 1000);
    try {
      await db.prepare(`INSERT INTO slm_writing_attempts(id,user_id,level,word_id,session_id,mode,idempotency_key,input_json,created_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).bind(id,userId,body.level,body.word_id,sessionId,body.mode,body.idempotency_key,input,at).run();
      return json({ ok: true, id, created_at: at }, 201);
    } catch { return json({ error: 'invalid_writing_attempt' }, 422); }
  }
  return null;
}
