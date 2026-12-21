import { randomUUID, randomBytes } from 'node:crypto';
import { issueWritingChallenge } from '../../src/slm-progression.js';
import { writePractice } from '../../src/slm-writing-practice.js';

const reply=(body,status=200)=>Response.json(body,{status});
export async function submitGuided(db,user,body) {
  const challenge=await issueWritingChallenge(db,user,body,reply);
  if(!challenge.ok)return challenge;
  return writePractice(db,user,{...body,challenge_id:(await challenge.json()).challenge_id},reply);
}

// Synthetic database fixture for tests of downstream assessment contracts.
// The separate HTTP journey test exercises real challenge issuance and grading.
export function seedVerifiedSession(sql,sessionId) {
  const session=sql.prepare('SELECT * FROM slm_learning_sessions WHERE id=?').get(sessionId);
  sql.prepare('UPDATE slm_learning_sessions SET progression_version=1 WHERE id=?').run(sessionId);
  const words=sql.prepare('SELECT word_id FROM slm_lesson_words WHERE level=? AND lesson_id=? ORDER BY ordinal').all(session.level,session.lesson_id);
  for(const {word_id:word} of words) {
    sql.prepare("UPDATE slm_learning_sessions SET status='in_progress',current_word_id=? WHERE id=?").run(word,sessionId);
    for(let stage=1;stage<=3;stage++){
      const id=randomUUID(),challenge=randomUUID(),key=randomUUID(),at=Math.floor(Date.now()/1000);
      sql.prepare('INSERT INTO slm_writing_challenges VALUES(?,?,?,?,?,?,?)').run(challenge,session.user_id,sessionId,word,key,at+600,stage);
      sql.prepare("INSERT INTO slm_writing_attempts(id,user_id,level,word_id,session_id,mode,idempotency_key,input_json,result_json,created_at) VALUES(?,?,?,?,?,'guided',?,'{}',?,?)")
        .run(id,session.user_id,session.level,word,sessionId,key,JSON.stringify({outcome:'passed',version:'slm-median-1'}),at);
      sql.prepare('INSERT INTO slm_progression_events VALUES(?,?,?,?,?,?,?)')
        .run(id,challenge,session.user_id,sessionId,word,stage,randomBytes(32).toString('hex'));
    }
  }
  sql.prepare('UPDATE slm_learning_sessions SET status=?,current_word_id=? WHERE id=?').run(session.status,session.current_word_id,sessionId);
}
