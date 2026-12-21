import { writingTraceHash } from './slm-progression.js';
import { WRITING_ASSETS } from './writing-assets.generated.js';
import { compareWritingReferences, evaluateWriting, HANDWRITING_VERSION, validWritingCells, writingCharacters } from './slm-handwriting.js';

const alternatives = compareWritingReferences(WRITING_ASSETS);

export async function practiceReceipts(db, userId, sessionId, wordId = null) {
  const rows = await db.prepare(`SELECT a.word_id,a.mode,a.result_json,e.stage FROM slm_writing_attempts a
    LEFT JOIN slm_progression_events e ON e.attempt_id=a.id
    WHERE a.user_id=? AND a.session_id=? AND a.result_json IS NOT NULL${wordId === null ? '' : ' AND a.word_id=?'}
    ORDER BY a.created_at,a.rowid`).bind(...(wordId === null ? [userId,sessionId] : [userId,sessionId,wordId])).all();
  const result = Object.create(null);
  for (const row of rows.results) {
    const grade = JSON.parse(row.result_json);
    if (grade.version !== HANDWRITING_VERSION) continue;
    const receipt = result[row.word_id] ||= { guided:0, independent:null };
    if (row.mode === 'guided' && grade.outcome === 'passed' && row.stage != null) receipt.guided++;
    if (row.mode === 'independent') receipt.independent = grade.outcome;
  }
  return result;
}

export async function writePractice(db, userId, body, json) {
  const { session_id:sessionId, word_id:wordId, mode, idempotency_key:key, cells, skip } = body;
  if (typeof sessionId !== 'string' || sessionId.length > 100 || typeof wordId !== 'string'
      || !['guided','independent'].includes(mode) || typeof key !== 'string' || !/^[\w-]{8,100}$/.test(key)
      || !validWritingCells(cells) || (skip !== undefined && (skip !== true || mode !== 'independent' || cells.length))) {
    return json({ error:'invalid_writing_attempt' },422);
  }
  const session = await db.prepare(`SELECT s.level,s.current_word_id,m.public_payload_json
    FROM slm_learning_sessions s
    JOIN slm_lesson_words w ON w.level=s.level AND w.lesson_id=s.lesson_id AND w.word_id=?
    JOIN slm_curriculum_memberships m ON m.level=w.level AND m.word_id=w.word_id
    WHERE s.id=? AND s.user_id=? AND s.status IN ('in_progress','completed')`).bind(wordId,sessionId,userId).first();
  if (!session?.public_payload_json || session.level !== body.level) return json({ error:'invalid_writing_attempt' },422);
  const input = JSON.stringify({ cells,skip:Boolean(skip) });
  async function replay() {
    const row = await db.prepare(`SELECT id,input_json,result_json,mode,word_id,session_id FROM slm_writing_attempts
      WHERE user_id=? AND idempotency_key=?`).bind(userId,key).first();
    if (!row) return null;
    if (row.input_json !== input || row.mode !== mode || row.word_id !== wordId || row.session_id !== sessionId || !row.result_json) {
      return json({ error:'idempotency_conflict' },409);
    }
    const receipts = await practiceReceipts(db,userId,sessionId,wordId);
    return json({ id:row.id,duplicate:true,grade:JSON.parse(row.result_json),receipt:receipts[wordId] });
  }
  const duplicate = await replay();
  if (duplicate) return duplicate;

  const characters = writingCharacters(JSON.parse(session.public_payload_json).hanzi);
  const references = characters.map(char => WRITING_ASSETS[char]);
  if (!references.length || references.some(ref => !ref)) return json({ error:'writing_reference_unavailable' },409);
  const grade = skip ? { outcome:'skipped',version:HANDWRITING_VERSION }
    : evaluateWriting(cells,references,{guided:mode==='guided',alternatives});
  if(mode==='guided'){
    if(typeof body.challenge_id!=='string'||!/^[a-f0-9-]{36}$/.test(body.challenge_id))return json({error:'writing_challenge_required'},409);
    const id=crypto.randomUUID(),passed=grade.outcome==='passed';
    const hash=passed?await writingTraceHash(cells):null;
    try {
      await db.batch([
        db.prepare(`INSERT INTO slm_writing_attempts(id,user_id,level,word_id,session_id,mode,idempotency_key,input_json,result_json,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(id,userId,body.level,wordId,sessionId,mode,key,input,JSON.stringify(grade),Math.floor(Date.now()/1000)),
        db.prepare(`INSERT INTO slm_progression_events(attempt_id,challenge_id,user_id,session_id,word_id,stage,trace_hash)
          VALUES(?,?,?,?,?,CASE WHEN ? THEN (SELECT COUNT(*)+1 FROM slm_progression_events WHERE session_id=? AND word_id=? AND stage IS NOT NULL) ELSE NULL END,?)`)
          .bind(id,body.challenge_id,userId,sessionId,wordId,Number(passed),sessionId,wordId,hash)
      ]);
    } catch {
      const duplicate = await replay();
      if (duplicate) return duplicate;
      // A new challenge cannot turn an already credited trace into new evidence.
      // The failed batch rolled back, so the learner can draw a fresh attempt.
      if (hash && await db.prepare('SELECT 1 AS found FROM slm_progression_events WHERE user_id=? AND trace_hash=?').bind(userId,hash).first()) {
        return json({error:'writing_trace_reused'},409);
      }
      return json({error:'writing_stage_conflict'},409);
    }
    const receipts=await practiceReceipts(db,userId,sessionId,wordId);
    return json({id,grade,receipt:receipts[wordId]},201);
  }
  const id = crypto.randomUUID();
  // Compute the word's receipt and eligibility once in the same write statement.
  // This keeps stale devices from advancing the stage or duplicating a pass.
  const result = await db.prepare(`WITH stats AS MATERIALIZED (
    SELECT COUNT(*) FILTER (WHERE mode='guided' AND json_extract(result_json,'$.outcome')='passed') AS guided,
      COUNT(*) FILTER (WHERE mode='independent' AND json_extract(result_json,'$.outcome')='passed') AS independent_passed,
      COUNT(*) FILTER (WHERE mode=? AND input_json=? AND json_extract(result_json,'$.outcome')='passed') AS duplicate_pass
    FROM slm_writing_attempts WHERE user_id=? AND session_id=? AND word_id=? AND json_extract(result_json,'$.version')=?
  ) INSERT INTO slm_writing_attempts
    (id,user_id,level,word_id,session_id,mode,idempotency_key,input_json,result_json,created_at)
    SELECT ?,?,?,?,?,?,?,?,?,? FROM stats WHERE EXISTS (
      SELECT 1 FROM slm_learning_sessions WHERE id=? AND user_id=? AND current_word_id=? AND status='in_progress'
    ) AND independent_passed=0 AND duplicate_pass=0 AND guided ${mode === 'guided' ? '<' : '>='} 3
    ON CONFLICT(user_id,idempotency_key) DO NOTHING
    RETURNING (SELECT guided FROM stats) AS prior_guided`)
    .bind(mode,input,userId,sessionId,wordId,HANDWRITING_VERSION,id,userId,body.level,wordId,sessionId,mode,key,input,JSON.stringify(grade),Math.floor(Date.now()/1000),
      sessionId,userId,wordId).all();
  if (!result.results?.length) {
    return await replay() || json({ error:'writing_stage_conflict' },409);
  }
  const receipt = { guided:Number(result.results[0].prior_guided) + Number(mode === 'guided' && grade.outcome === 'passed'),
    independent:mode === 'independent' ? grade.outcome : null };
  return json({ id,grade,receipt },201);
}
