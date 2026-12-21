// Only server-issued, single-use challenges can create progression receipts.
export async function issueWritingChallenge(db,user,body,json) {
  const {level,session_id:session,word_id:word,mode,idempotency_key:key}=body;
  if(mode!=='guided'||typeof session!=='string'||session.length>100||typeof word!=='string'||word.length>128
    ||typeof key!=='string'||!/^[-\w]{8,100}$/.test(key)) return json({error:'invalid_writing_attempt'},422);
  const existing=await db.prepare('SELECT * FROM slm_writing_challenges WHERE user_id=? AND idempotency_key=?').bind(user,key).first();
  if(existing) return existing.session_id===session&&existing.word_id===word
    ? json({challenge_id:existing.id}) : json({error:'idempotency_conflict'},409);
  const current=await db.prepare(`SELECT 1+(SELECT COUNT(*) FROM slm_progression_events e WHERE e.session_id=s.id AND e.word_id=w.word_id AND e.stage IS NOT NULL) AS stage FROM slm_learning_sessions s
    JOIN slm_lesson_words w ON w.level=s.level AND w.lesson_id=s.lesson_id AND w.word_id=s.current_word_id
    WHERE s.id=? AND s.user_id=? AND s.level=? AND s.current_word_id=? AND s.status='in_progress' AND s.progression_version=1
      AND (SELECT COUNT(*) FROM slm_progression_events e WHERE e.session_id=s.id AND e.word_id=w.word_id AND e.stage IS NOT NULL)<3`)
    .bind(session,user,level,word).first();
  if(!current){
    const owned=await db.prepare('SELECT 1 FROM slm_learning_sessions WHERE id=? AND user_id=? AND level=?').bind(session,user,level).first();
    return json({error:owned?'writing_stage_conflict':'invalid_writing_attempt'},owned?409:422);
  }
  const id=crypto.randomUUID(),expires=Math.floor(Date.now()/1000)+600;
  await db.prepare(`INSERT INTO slm_writing_challenges(id,user_id,session_id,word_id,idempotency_key,expires_at,stage)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id,idempotency_key) DO NOTHING`).bind(id,user,session,word,key,expires,current.stage).run();
  const row=await db.prepare('SELECT id,session_id,word_id FROM slm_writing_challenges WHERE user_id=? AND idempotency_key=?').bind(user,key).first();
  return row?.session_id===session&&row.word_id===word ? json({challenge_id:row.id}) : json({error:'idempotency_conflict'},409);
}

// Resample strokes by distance so changing sample density does not create a
// new receipt. Quantization tolerates insignificant pointer rounding.
export async function writingTraceHash(cells) {
  const normalized=cells.map(strokes=>strokes.map(points=>{
    const lengths=[0];
    for(let i=1;i<points.length;i++) lengths.push(lengths[i-1]+Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]));
    const total=lengths.at(-1);
    return Array.from({length:12},(_,i)=>{
      const d=total*i/11;
      let j=1;while(j<lengths.length-1&&lengths[j]<d)j++;
      const a=points[j-1]||points[0],b=points[j]||a;
      const t=(lengths[j]-lengths[j-1]) ? (d-lengths[j-1])/(lengths[j]-lengths[j-1]) : 0;
      return [0,1].map(k=>Math.round((a[k]+(b[k]-a[k])*t)/10));
    });
  }));
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(normalized)));
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}

export async function verifiedLesson(db,user,level,lesson,session=null) {
  return Boolean(await db.prepare(`SELECT s.id FROM slm_learning_sessions s
    WHERE s.user_id=? AND s.level=? AND s.lesson_id=? AND s.status='completed' AND s.progression_version=1
      AND (? IS NULL OR s.id=?)
      AND EXISTS(SELECT 1 FROM slm_lesson_words w WHERE w.level=s.level AND w.lesson_id=s.lesson_id)
      AND NOT EXISTS(SELECT 1 FROM slm_lesson_words w WHERE w.level=s.level AND w.lesson_id=s.lesson_id
        AND (SELECT COUNT(*) FROM slm_progression_events e WHERE e.session_id=s.id AND e.word_id=w.word_id AND e.stage IS NOT NULL)!=3)
    LIMIT 1`).bind(user,level,lesson,session,session).first());
}
