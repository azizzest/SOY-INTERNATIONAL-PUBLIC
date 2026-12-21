import { createPlacementQuestions, gradePlacementQuestions, publicPlacementQuestions } from './placement.js';
import { WRITING_REFERENCE } from './writing-reference.js';
import { validateStrokeTraces } from './writing-validation.js';
import { readBoundedJson } from './request-body.js';

export const FINAL_EXAM_QUESTION_COUNT=40;
export const FINAL_EXAM_BANK_VERSION='hsk-final-pinyin-v1';
export const CERTIFICATION_POLICY_VERSION='3.0';
export const CERTIFICATION_STANDARD=Object.freeze({lesson_completion_percent:0,vocabulary_mastery_percent:100,writing_mastery_percent:0,final_exam_percent:90});
const encoder=new TextEncoder();
const approved=value=>['founder_approved','human_approved','verified','approved'].includes(String(value||'').toLowerCase());
function json(data,status=200,headers={}){return new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer',...headers}});}
function now(){return Math.floor(Date.now()/1000);}
function b64url(bytes){let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'');}
async function digest(value){return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(String(value)))));}
function rateStatement(db,key,seconds,at){return db.prepare(`INSERT INTO rate_limits(key,window_start,hit_count) VALUES(?,?,1)
  ON CONFLICT(key) DO UPDATE SET window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END,
  hit_count=CASE WHEN window_start<=? THEN 1 ELSE hit_count+1 END RETURNING hit_count`).bind(key,at,at-seconds,at-seconds);}
async function writeAllowed(request,env,userId,label,accountLimit=10,ipLimit=20){
  const secret=String(env.RATE_LIMIT_SECRET||'').trim();if(!secret||/^(configure-me|REPLACE_)/i.test(secret))return null;
  const ip=request.headers.get('CF-Connecting-IP')||'unknown',ipKey=`course:${label}:ip:${await digest(`${secret}:${ip}`)}`,at=now();
  const result=await env.DB.batch([rateStatement(env.DB,ipKey,600,at),rateStatement(env.DB,`course:${label}:user:${userId}`,600,at)]);
  return Number(result[0]?.results?.[0]?.hit_count)<=ipLimit&&Number(result[1]?.results?.[0]?.hit_count)<=accountLimit;
}
function levelFromPath(path,prefix){const match=path.match(new RegExp(`^${prefix}/([1-4])/(start|submit)$`));return match?{level:Number(match[1]),action:match[2]}:null;}
function evidencePath(path){const match=path.match(/^\/api\/v1\/learning\/(lessons|vocabulary|writing)\/([1-4])(?:\/([^/]+))?$/);return match?{kind:match[1],level:Number(match[2]),action:match[3]||null}:null;}
const isApproved=value=>approved(value);
function approvedMeaning(row,language){
  const values=Array.isArray(row?.[`meaning_${language}`])?row[`meaning_${language}`]:[];
  return values.find(item=>isApproved(item?.verification_status)&&typeof item.value==='string'&&item.value.trim())?.value?.trim()||'';
}
function shuffled(values){const result=[...values];for(let i=result.length-1;i>0;i--){const n=crypto.getRandomValues(new Uint32Array(1))[0]%(i+1);[result[i],result[n]]=[result[n],result[i]];}return result;}
function createEvidenceQuestions(rows,language,count=rows.length,priorityIds=null){
  const usable=(rows||[]).map(row=>({word_id:String(row.word_id),hanzi:String(row.payload?.hanzi||''),pinyin:String(row.payload?.pinyin||''),answer:approvedMeaning(row.payload,language)})).filter(row=>row.word_id&&row.hanzi&&row.answer);
  if(usable.length!==rows.length||usable.length<4||!Number.isInteger(count)||count<1||count>100||count>usable.length)return null;
  const ordered=shuffled(usable);if(priorityIds)ordered.sort((a,b)=>Number(priorityIds.has(b.word_id))-Number(priorityIds.has(a.word_id)));
  return ordered.slice(0,count).map(target=>{
    const distractors=shuffled([...new Set(usable.filter(row=>row.word_id!==target.word_id&&row.answer!==target.answer).map(row=>row.answer))]).slice(0,3);
    if(distractors.length!==3)return null;
    const options=shuffled([{id:crypto.randomUUID(),text:target.answer,correct:true},...distractors.map(text=>({id:crypto.randomUUID(),text,correct:false}))]);
    return{id:crypto.randomUUID(),word_id:target.word_id,hanzi:target.hanzi,pinyin:target.pinyin,options:options.map(({id,text})=>({id,text})),correct_choice_id:options.find(option=>option.correct).id};
  });
}
function publicEvidenceQuestions(questions){return(questions||[]).map(({id,hanzi,pinyin,options})=>({id,hanzi,pinyin,options}));}
function gradeEvidenceQuestions(questions,answers){
  if(!Array.isArray(questions)||!Array.isArray(answers)||answers.length!==questions.length||new Set(answers.map(item=>item?.question_id)).size!==answers.length)return null;
  const byId=new Map(questions.map(item=>[item.id,item]));let correct=0;const correctWords=[];
  for(const answer of answers){const question=byId.get(answer?.question_id);if(!question||!question.options.some(option=>option.id===answer?.choice_id))return null;if(question.correct_choice_id===answer.choice_id){correct++;correctWords.push({word_id:question.word_id,question_id:question.id});}}
  return{correct,total:questions.length,correctWords};
}
async function approvedCurriculumRows(env,level){
  const rows=await env.DB.prepare("SELECT word_id,payload_json FROM curriculum_words WHERE level=? ORDER BY ordinal").bind(String(level)).all();
  return(rows.results||[]).flatMap(row=>{try{const payload=JSON.parse(row.payload_json);return isApproved(payload.verification_status)?[{word_id:row.word_id,payload}]:[];}catch{return[];}});
}
async function evidenceRules(env,level){return env.DB.prepare('SELECT rule_version,status,rules_json FROM course_evidence_rule_policies WHERE level=?').bind(level).first();}
async function learnerCanStudy(env,current,level){if(!current.row.verified_at)return false;const onboarding=await env.DB.prepare('SELECT status FROM learner_onboarding WHERE user_id=?').bind(current.row.id).first();return onboarding?.status==='completed'&&level<=Number(current.row.hsk_level);}
async function hexDigest(value){const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value)));return [...bytes].map(byte=>byte.toString(16).padStart(2,'0')).join('');}
const COURSE_BODY_TOO_LARGE=Symbol('course-body-too-large');
async function readJsonBody(request,maxBytes=120000){
  const declared=request.headers.get('Content-Length');if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>maxBytes))return COURSE_BODY_TOO_LARGE;
  if(!request.body)return null;
  const reader=request.body.getReader(),decoder=new TextDecoder();let bytes=0,text='';
  try{while(true){const{done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>maxBytes){await reader.cancel();return COURSE_BODY_TOO_LARGE;}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
  catch{try{await reader.cancel();}catch{}return null;}
  try{const value=JSON.parse(text);return value&&typeof value==='object'&&!Array.isArray(value)?value:null;}catch{return null;}
}
function publicQuestion(question){return{id:question.id,hanzi:question.hanzi,pinyin:question.pinyin,options:question.options};}
async function startEvidenceAttempt(request,env,current,route){
  if(!await learnerCanStudy(env,current,route.level))return json({error:current.row.verified_at?'course_level_not_selected':'email_not_verified'},403);
  const startLimit=route.kind==='writing'?40:route.kind==='vocabulary'?20:12;
  const allowed=await writeAllowed(request,env,current.row.id,`${route.kind}-start`,startLimit,startLimit*3);if(allowed===null)return json({error:'service_unavailable'},503);if(!allowed)return json({error:'rate_limited'},429);
  const rules=await evidenceRules(env,route.level);if(!rules)return json({error:'evidence_rules_unavailable'},503);
  const at=now(),expires=at+30*60,id=crypto.randomUUID(),lang=['en','ru','tg'].includes(current.row.language)?current.row.language:'en';
  if(route.kind==='lessons'){
    const body=await readJsonBody(request,4000);if(body===COURSE_BODY_TOO_LARGE)return json({error:'payload_too_large'},413);const lessonId=String(body?.lesson_id||'');if(!/^[A-Za-z0-9_.:-]{1,80}$/.test(lessonId))return json({error:'invalid_lesson'},422);
    const catalog=await env.DB.prepare("SELECT lesson_id FROM course_lesson_catalog WHERE level=? AND lesson_id=? AND approved=1").bind(route.level,lessonId).first();if(!catalog)return json({error:'lesson_mapping_unavailable'},404);
    const mapped=await env.DB.prepare(`SELECT DISTINCT c.word_id,c.payload_json FROM course_lesson_word_mappings m JOIN curriculum_words c ON c.word_id=m.word_id AND c.level=CAST(m.level AS TEXT) WHERE m.level=? AND m.lesson_id=? AND m.review_status='approved' AND length(trim(m.source_record_id))>0 AND lower(json_extract(c.payload_json,'$.verification_status')) IN ('founder_approved','human_approved','verified','approved') ORDER BY c.word_id`).bind(route.level,lessonId).all();
    const rows=(mapped.results||[]).map(row=>({word_id:row.word_id,payload:JSON.parse(row.payload_json)}));if(!rows.length)return json({error:'lesson_mapping_unavailable'},409);
    const questions=createEvidenceQuestions(rows,lang,rows.length);if(!questions)return json({error:'approved_translation_or_lesson_data_unavailable'},503);
    const idValue=crypto.randomUUID();await env.DB.prepare("INSERT INTO course_lesson_attempts(id,user_id,level,lesson_id,rule_version,status,questions_json,expires_at,created_at) VALUES(?,?,?, ?,?,'in_progress',?,?,?)").bind(idValue,current.row.id,route.level,lessonId,rules.rule_version,JSON.stringify(questions),expires,at).run();
    return json({attempt_id:idValue,level:route.level,lesson_id:lessonId,question_count:questions.length,expires_at:expires,questions:publicEvidenceQuestions(questions),evidence_rule_status:rules.status});
  }
  if(route.kind==='vocabulary'){
    const options=await readJsonBody(request,4000);if(options===COURSE_BODY_TOO_LARGE)return json({error:'payload_too_large'},413);const questionCount=options?.question_count===undefined?20:Number(options.question_count);if(!options||!Number.isInteger(questionCount)||questionCount<10||questionCount>50)return json({error:'invalid_question_count'},422);
    const rows=await approvedCurriculumRows(env,route.level);if(rows.length<13)return json({error:'validated_vocabulary_unavailable'},503);
    const prior=await env.DB.prepare("SELECT word_id FROM current_vocabulary_mastery WHERE user_id=? AND level=? AND mastered=1").bind(current.row.id,route.level).all();
    const mastered=new Set((prior.results||[]).map(row=>row.word_id)),pending=rows.filter(row=>!mastered.has(row.word_id));
    const questions=createEvidenceQuestions(rows,lang,questionCount,new Set(pending.map(row=>row.word_id)));if(!questions)return json({error:'approved_translation_unavailable'},503);
    await env.DB.prepare("INSERT INTO course_vocabulary_attempts(id,user_id,level,rule_version,status,questions_json,expires_at,created_at) VALUES(?,?,?,?,'in_progress',?,?,?)").bind(id,current.row.id,route.level,rules.rule_version,JSON.stringify(questions),expires,at).run();
    return json({attempt_id:id,level:route.level,question_count:questions.length,expires_at:expires,questions:publicEvidenceQuestions(questions),evidence_rule_status:rules.status});
  }
  const body=await readJsonBody(request,4000);if(body===COURSE_BODY_TOO_LARGE)return json({error:'payload_too_large'},413);const hanzi=String(body?.hanzi||'');const reference=WRITING_REFERENCE[hanzi];
  if(!reference||!reference.levels.includes(route.level))return json({error:'writing_character_unavailable'},404);
  const row=await env.DB.prepare("SELECT 1 AS approved FROM curriculum_words WHERE level=? AND instr(json_extract(payload_json,'$.hanzi'),?)>0 AND lower(json_extract(payload_json,'$.verification_status')) IN ('founder_approved','human_approved','verified','approved') LIMIT 1").bind(String(route.level),hanzi).first();if(!row)return json({error:'writing_character_unavailable'},404);
  await env.DB.prepare("INSERT INTO course_writing_attempts(id,user_id,level,hanzi,rule_version,source_hash,status,expires_at,created_at) VALUES(?,?,?,?,?,?,'in_progress',?,?)").bind(id,current.row.id,route.level,hanzi,rules.rule_version,reference.sha256,expires,at).run();
  return json({attempt_id:id,level:route.level,hanzi,stroke_count:reference.stroke_count,expires_at:expires,evidence_rule_status:rules.status});
}
async function submitEvidenceAttempt(request,env,current,route){
  if(!await learnerCanStudy(env,current,route.level))return json({error:current.row.verified_at?'course_level_not_selected':'email_not_verified'},403);
  const submitLimit=route.kind==='writing'?60:route.kind==='vocabulary'?30:12;
  const allowed=await writeAllowed(request,env,current.row.id,`${route.kind}-submit`,submitLimit,submitLimit*3);if(allowed===null)return json({error:'service_unavailable'},503);if(!allowed)return json({error:'rate_limited'},429);
  const body=await readJsonBody(request,120000);if(body===COURSE_BODY_TOO_LARGE)return json({error:'payload_too_large'},413);if(!body)return json({error:'invalid_request'},400);
  if(route.kind==='writing')return submitWritingEvidence(request,env,current,route,body);
  if(!Array.isArray(body.answers))return json({error:'invalid_answers'},422);
  const table=route.kind==='lessons'?'course_lesson_attempts':'course_vocabulary_attempts';
  const attempt=route.kind==='lessons'
    ?await env.DB.prepare("SELECT id,user_id,level,lesson_id,rule_version,status,questions_json,expires_at FROM course_lesson_attempts WHERE id=? AND user_id=? AND level=?").bind(String(body.attempt_id||''),current.row.id,route.level).first()
    :await env.DB.prepare("SELECT id,user_id,level,rule_version,status,questions_json,expires_at FROM course_vocabulary_attempts WHERE id=? AND user_id=? AND level=?").bind(String(body.attempt_id||''),current.row.id,route.level).first();
  if(!attempt||attempt.status!=='in_progress')return json({error:'attempt_unavailable'},409);
  if(Number(attempt.expires_at)<=now()){await env.DB.prepare(`UPDATE ${table} SET status='expired',questions_json='[]' WHERE id=? AND status='in_progress'`).bind(attempt.id).run();return json({error:'attempt_expired'},410);}
  const questions=JSON.parse(attempt.questions_json),grade=gradeEvidenceQuestions(questions,body.answers);if(!grade)return json({error:'invalid_answers'},422);
  const at=now(),allCorrect=grade.correct===grade.total,result={correct:grade.correct,total:grade.total,percent:Math.floor(grade.correct*10000/grade.total)/100,all_correct:allCorrect,mastered:grade.correctWords,rule_version:attempt.rule_version};
  if(route.kind==='vocabulary'){
    const statements=[env.DB.prepare("UPDATE course_vocabulary_attempts SET status='submitted',questions_json='[]',result_json=?,submitted_at=? WHERE id=? AND user_id=? AND status='in_progress' AND expires_at>?").bind(JSON.stringify(result),at,attempt.id,current.row.id,at)];
    statements.push(env.DB.prepare(`INSERT OR IGNORE INTO course_vocabulary_mastery(user_id,level,word_id,mastered_at,evidence_id,evidence_attempt_id)
      SELECT ?,?,json_extract(item.value,'$.word_id'),?,?||':'||json_extract(item.value,'$.question_id'),?
      FROM course_vocabulary_attempts a,json_each(a.result_json,'$.mastered') item
      WHERE a.id=? AND a.user_id=? AND a.level=? AND a.status='submitted' AND a.result_json=?`).bind(current.row.id,route.level,at,attempt.id,attempt.id,attempt.id,current.row.id,route.level,JSON.stringify(result)));
    statements.push(env.DB.prepare(`INSERT INTO current_vocabulary_mastery(user_id,level,word_id,mastered,evidence_attempt_id,updated_at)
      SELECT ?,?,json_extract(item.value,'$.word_id'),1,?,? FROM course_vocabulary_attempts a,json_each(a.result_json,'$.mastered') item
      WHERE a.id=? AND a.user_id=? AND a.status='submitted'
      ON CONFLICT(user_id,level,word_id) DO UPDATE SET mastered=1,evidence_attempt_id=excluded.evidence_attempt_id,updated_at=excluded.updated_at`).bind(current.row.id,route.level,attempt.id,at,attempt.id,current.row.id));
    statements.push(env.DB.prepare("INSERT OR IGNORE INTO learning_activity(user_id,source_kind,source_id,occurred_at) SELECT ?,'vocabulary',id,submitted_at FROM course_vocabulary_attempts WHERE id=? AND user_id=? AND status='submitted'").bind(current.row.id,attempt.id,current.row.id));
    const saved=await env.DB.batch(statements);if(!Number(saved[0]?.meta?.changes||0))return json({error:'attempt_unavailable'},409);
    return json({ok:true,result:{correct:result.correct,total:result.total,percent:result.percent,mastered_words:grade.correctWords.length,evidence_rule_status:(await evidenceRules(env,route.level))?.status||'missing'}});
  }
  const lessonId=attempt.lesson_id;
  const statements=[env.DB.prepare("UPDATE course_lesson_attempts SET status='submitted',questions_json='[]',result_json=?,submitted_at=? WHERE id=? AND user_id=? AND status='in_progress' AND expires_at>?").bind(JSON.stringify(result),at,attempt.id,current.row.id,at)];
  if(allCorrect)statements.push(env.DB.prepare(`INSERT OR IGNORE INTO course_lesson_completions(user_id,level,lesson_id,completed_at,evidence_id)
    SELECT ?,?,?,?,? FROM course_lesson_attempts a JOIN course_lesson_catalog l ON l.level=a.level AND l.lesson_id=a.lesson_id
    WHERE a.id=? AND a.user_id=? AND a.status='submitted' AND json_extract(a.result_json,'$.all_correct')=1 AND l.approved=1
    AND EXISTS(SELECT 1 FROM course_lesson_word_mappings m WHERE m.level=a.level AND m.lesson_id=a.lesson_id AND m.review_status='approved' AND length(trim(m.source_record_id))>0)`).bind(current.row.id,route.level,lessonId,at,attempt.id,attempt.id,current.row.id));
  statements.push(env.DB.prepare("INSERT OR IGNORE INTO learning_activity(user_id,source_kind,source_id,occurred_at) SELECT ?,'lesson',id,submitted_at FROM course_lesson_attempts WHERE id=? AND user_id=? AND status='submitted'").bind(current.row.id,attempt.id,current.row.id));
  const saved=await env.DB.batch(statements);if(!Number(saved[0]?.meta?.changes||0))return json({error:'attempt_unavailable'},409);
  const completion=allCorrect?await env.DB.prepare('SELECT evidence_id FROM course_lesson_completions WHERE user_id=? AND level=? AND lesson_id=?').bind(current.row.id,route.level,lessonId).first():null;
  return json({ok:true,result:{correct:result.correct,total:result.total,percent:result.percent,lesson_completed:Boolean(completion?.evidence_id===attempt.id),evidence_rule_status:(await evidenceRules(env,route.level))?.status||'missing'}});
}
async function submitWritingEvidence(request,env,current,route,body){
  const attempt=await env.DB.prepare("SELECT id,user_id,level,hanzi,rule_version,source_hash,status,expires_at FROM course_writing_attempts WHERE id=? AND user_id=? AND level=?").bind(String(body.attempt_id||''),current.row.id,route.level).first();
  if(!attempt||attempt.status!=='in_progress')return json({error:'attempt_unavailable'},409);
  if(Number(attempt.expires_at)<=now()){await env.DB.prepare("UPDATE course_writing_attempts SET status='expired' WHERE id=? AND status='in_progress'").bind(attempt.id).run();return json({error:'attempt_expired'},410);}
  const data=body.stroke_data,ref=WRITING_REFERENCE[attempt.hanzi];if(!data||!Array.isArray(data.strokes)||!Array.isArray(data.medians)||data.strokes.length!==ref?.stroke_count||data.strokes.length!==data.medians.length)return json({error:'invalid_stroke_data'},422);
  const canonical=JSON.stringify({strokes:data.strokes,medians:data.medians,radStrokes:Array.isArray(data.radStrokes)?data.radStrokes:[]});
  if(await hexDigest(canonical)!==attempt.source_hash||!validateStrokeTraces(body.traces,data.medians))return json({error:'stroke_validation_failed'},422);
  const canonicalTraces=JSON.stringify(body.traces.map(stroke=>stroke.map(([x,y])=>[Number(x),Number(y)])));
  const traceHash=await hexDigest(canonicalTraces);
  const replayed=await env.DB.prepare("SELECT 1 AS found FROM course_writing_attempts WHERE user_id=? AND level=? AND hanzi=? AND status='submitted' AND json_extract(result_json,'$.trace_hash')=? LIMIT 1").bind(current.row.id,route.level,attempt.hanzi,traceHash).first();
  if(replayed)return json({error:'writing_trace_replayed'},409);
  // Geometry validation is suitable for private practice feedback, but a
  // client-submitted trace cannot prove human drawing. Keep this route
  // practice-only until progress/credential anti-replay design is approved.
  const at=now(),result={practice_validated:true,mastery_credit:false,stroke_count:ref.stroke_count,source_hash:attempt.source_hash,trace_hash:traceHash,rule_version:attempt.rule_version};
  const writes=await env.DB.batch([
    env.DB.prepare(`UPDATE course_writing_attempts SET status='submitted',result_json=?,submitted_at=? WHERE id=? AND user_id=? AND status='in_progress' AND expires_at>?
      AND NOT EXISTS(SELECT 1 FROM course_writing_attempts previous WHERE previous.user_id=? AND previous.level=? AND previous.hanzi=? AND previous.status='submitted' AND json_extract(previous.result_json,'$.trace_hash')=?)`)
      .bind(JSON.stringify(result),at,attempt.id,current.row.id,at,current.row.id,route.level,attempt.hanzi,traceHash),
  ]);
  if(!Number(writes[0]?.meta?.changes||0))return json({error:'attempt_unavailable_or_trace_replayed'},409);
  return json({ok:true,result:{practice_validated:true,mastery_credit:false,hanzi:attempt.hanzi,stroke_count:ref.stroke_count,evidence_rule_status:(await evidenceRules(env,route.level))?.status||'missing'}});
}
async function handleEvidenceApi(request,env,current,url){
  const route=evidencePath(url.pathname);if(!route)return null;
  if(!current.row.verified_at)return json({error:'email_not_verified'},403);
  if(route.kind==='lessons'&&!route.action&&request.method==='GET'){
    if(!await learnerCanStudy(env,current,route.level))return json({error:'course_level_not_selected'},403);
    const rows=await env.DB.prepare(`SELECT DISTINCT l.lesson_id,COUNT(DISTINCT m.word_id) AS word_count FROM course_lesson_catalog l JOIN course_lesson_word_mappings m ON m.level=l.level AND m.lesson_id=l.lesson_id JOIN curriculum_words w ON w.word_id=m.word_id AND w.level=CAST(l.level AS TEXT) WHERE l.level=? AND l.approved=1 AND m.review_status='approved' AND length(trim(m.source_record_id))>0 AND lower(json_extract(w.payload_json,'$.verification_status')) IN ('founder_approved','human_approved','verified','approved') GROUP BY l.lesson_id ORDER BY l.lesson_id`).bind(route.level).all();
    return json({level:route.level,lessons:rows.results||[],source_mapped:true});
  }
  if(!['start','submit'].includes(route.action)||request.method!=='POST')return json({error:'method_not_allowed'},405);
  if(request.headers.get('X-CSRF-Token')!==current.row.csrf_token)return json({error:'csrf_failed'},403);
  return route.action==='start'?startEvidenceAttempt(request,env,current,route):submitEvidenceAttempt(request,env,current,route);
}

function ratioRequirement(completed,total,thresholdPercent){
  const done=Number.isInteger(Number(completed))&&Number(completed)>=0?Number(completed):0;
  const required=Number.isInteger(Number(total))&&Number(total)>=0?Number(total):0;
  const available=required>0;
  const met=available&&done<=required&&done*100>=required*thresholdPercent;
  return {completed:done,total:required,threshold_percent:thresholdPercent,percent:available?Math.floor(done/required*10000)/100:null,available,met};
}

export function evaluateCertificationRequirements({policy=CERTIFICATION_STANDARD,lessons,vocabulary,writing,exam}){
  const requirements={
    vocabulary_mastery:ratioRequirement(vocabulary?.completed,vocabulary?.total,policy.vocabulary_mastery_percent),
    final_exam:ratioRequirement(exam?.score,exam?.total,Number.isInteger(Number(exam?.threshold_percent))?Number(exam.threshold_percent):policy.final_exam_percent)
  };
  return {policy_version:CERTIFICATION_POLICY_VERSION,requirements,eligible:Object.values(requirements).every(item=>item.met)};
}

async function certificationReadiness(env,userId,level,examOverride=null){
  const policyRow=await env.DB.prepare('SELECT lesson_completion_percent,vocabulary_mastery_percent,writing_mastery_percent,final_exam_percent,policy_version FROM course_certification_policies WHERE level=?').bind(level).first();
  if(!policyRow)return null;
  const records=await env.DB.prepare('SELECT word_id,payload_json FROM curriculum_words WHERE level=? ORDER BY ordinal').bind(String(level)).all();
  const approvedRecords=(records.results||[]).map(row=>({word_id:row.word_id,payload:JSON.parse(row.payload_json)})).filter(row=>approved(row.payload.verification_status));
  const wordIds=new Set(approvedRecords.map(row=>row.word_id));
  const characters=new Set();
  for(const row of approvedRecords)for(const char of Array.from(String(row.payload.hanzi||'')))if(/\p{Script=Han}/u.test(char))characters.add(char);
  const vocabRows=await env.DB.prepare(`SELECT COUNT(DISTINCT m.word_id) AS completed FROM course_vocabulary_mastery m JOIN curriculum_words c ON c.word_id=m.word_id AND c.level=? JOIN course_vocabulary_attempts a ON a.id=m.evidence_attempt_id AND a.user_id=m.user_id AND a.level=m.level AND a.status='submitted' LEFT JOIN current_vocabulary_mastery cm ON cm.user_id=m.user_id AND cm.level=m.level AND cm.word_id=m.word_id WHERE m.user_id=? AND COALESCE(cm.mastered,1)=1 AND m.level=? AND lower(json_extract(c.payload_json,'$.verification_status')) IN ('founder_approved','human_approved','verified','approved') AND EXISTS(SELECT 1 FROM json_each(a.result_json,'$.mastered') j WHERE json_extract(j.value,'$.word_id')=m.word_id)`).bind(String(level),userId,level).first();
  let exam=examOverride;
  let currentExamFormat=exam?.bank_version==='soy-learning-four-component-v1';
  if(!exam){const latest=await env.DB.prepare("SELECT score,total,threshold_percent,bank_version FROM final_exam_attempts WHERE user_id=? AND level=? AND status='submitted' ORDER BY submitted_at DESC LIMIT 1").bind(userId,level).first();currentExamFormat=latest?.bank_version==='soy-learning-four-component-v1';exam=latest?{score:Number(latest.score),total:Number(latest.total),threshold_percent:currentExamFormat?Number(policyRow.final_exam_percent):Number(latest.threshold_percent||policyRow.final_exam_percent)}:{score:0,total:0,threshold_percent:Number(policyRow.final_exam_percent)};}
  const evaluation=evaluateCertificationRequirements({policy:{lesson_completion_percent:Number(policyRow.lesson_completion_percent),vocabulary_mastery_percent:Number(policyRow.vocabulary_mastery_percent),writing_mastery_percent:Number(policyRow.writing_mastery_percent),final_exam_percent:Number(policyRow.final_exam_percent)},vocabulary:{completed:Number(vocabRows?.completed||0),total:wordIds.size},exam});
  const rulesApproved=policyRow.policy_version==='3.0';
  const evidence={vocabulary_mastery_available:true,evidence_rules_status:rulesApproved?'founder_approved':'policy_migration_required',evidence_rule_version:'vocabulary-v2.0'};
  return {...evaluation,eligible:evaluation.eligible&&rulesApproved&&currentExamFormat,policy_version:policyRow.policy_version,evidence_rule_version:'vocabulary-v2.0',evidence_rules_approved:rulesApproved,policy:{vocabulary_mastery_percent:Number(policyRow.vocabulary_mastery_percent),final_exam_percent:Number(policyRow.final_exam_percent)},evidence:{...evidence,final_exam_format:currentExamFormat?'soy-learning-four-component-v1':'legacy_exam_not_eligible_for_new_award'}};
}

export async function issueFourComponentCertificate(env,current,level,attemptId){
  const final=await env.DB.prepare("SELECT score,total,threshold_percent,passed,bank_version FROM final_exam_attempts WHERE id=? AND user_id=? AND level=? AND status='submitted'").bind(attemptId,current.row.id,level).first();
  if(!final||final.bank_version!=='soy-learning-four-component-v1'||Number(final.passed)!==1||Number(final.threshold_percent)!==90)return null;
  const readiness=await certificationReadiness(env,current.row.id,level);
  if(!readiness?.eligible)return null;
  const existing=await env.DB.prepare('SELECT verification_id,level,issued_at FROM learner_certificates WHERE user_id=? AND level=? AND status=\'issued\'').bind(current.row.id,level).first();
  if(existing)return{verification_id:existing.verification_id,level:Number(existing.level),issued_at:Number(existing.issued_at)};
  const at=now(),completionId=crypto.randomUUID(),certificateId=crypto.randomUUID(),verificationId=`SOY-CERT-${b64url(crypto.getRandomValues(new Uint8Array(32)))}`;
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO course_completions(id,user_id,level,final_exam_attempt_id,score,total,threshold_percent,completed_at,policy_version,requirements_json) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(completionId,current.row.id,level,attemptId,Number(final.score),Number(final.total),90,at,CERTIFICATION_POLICY_VERSION,JSON.stringify(readiness.requirements)),
    env.DB.prepare("INSERT OR IGNORE INTO learner_certificates(id,verification_id,user_id,course_completion_id,level,issued_at,status,template_version) SELECT ?,?,?,id,?,?,'issued','soyint-course-v1' FROM course_completions WHERE user_id=? AND level=? AND final_exam_attempt_id=?").bind(certificateId,verificationId,current.row.id,level,at,current.row.id,level,attemptId),
    env.DB.prepare("INSERT OR IGNORE INTO certificate_events(id,certificate_id,event,created_at) SELECT ?,id,'issued',? FROM learner_certificates WHERE verification_id=? AND status='issued'").bind(crypto.randomUUID(),at,verificationId)
  ]);
  const certificate=await env.DB.prepare('SELECT verification_id,level,issued_at FROM learner_certificates WHERE user_id=? AND level=? AND status=\'issued\'').bind(current.row.id,level).first();
  return certificate?{verification_id:certificate.verification_id,level:Number(certificate.level),issued_at:Number(certificate.issued_at)}:null;
}

async function publicSlmCertificate(db, number) {
  const row=await db.prepare('SELECT certificate_number,level,issued_at FROM slm_certificates WHERE certificate_number=?').bind(number).first();
  return row ? {certificate_number:row.certificate_number,level:Number(row.level),issued_at:Number(row.issued_at),
    award_type:'SOY-INT course completion certificate',official_hsk_qualification:false} : null;
}

export async function handlePublicCertificate(request,env,url){
  const match=url.pathname.match(/^\/api\/v1\/public\/certificates\/([A-Za-z0-9_-]{20,80})$/);if(!match)return null;
  if(request.method!=='GET')return json({error:'method_not_allowed'},405);
  const allowed=await writeAllowed(request,env,'public','certificate-verify',120,120);if(allowed===null)return json({error:'service_unavailable'},503);if(!allowed)return json({error:'rate_limited'},429);
  if(/^SOY-SLM-[A-F0-9]{32}$/.test(match[1])){
    const certificate=await publicSlmCertificate(env.DB,match[1]);
    return certificate?json({authentic:true,status:'valid',certificate}):json({error:'certificate_not_found'},404);
  }
  const row=await env.DB.prepare(`SELECT c.verification_id,c.level,c.issued_at,c.status,c.revoked_at
    FROM learner_certificates c WHERE c.verification_id=?`).bind(match[1]).first();
  if(!row)return json({error:'certificate_not_found'},404);
  return json({authentic:true,status:row.status==='issued'?'valid':'revoked',certificate:{verification_id:row.verification_id,course_level:Number(row.level),issued_at:Number(row.issued_at),revoked_at:row.revoked_at===null?null:Number(row.revoked_at),award_type:'SOY-INT course completion certificate',official_hsk_qualification:false}});
}

async function roadmap(env,current){
  const state=await env.DB.prepare('SELECT status,current_level,recommended_level,selected_level FROM learner_onboarding WHERE user_id=?').bind(current.row.id).first();
  const completions=await env.DB.prepare('SELECT c.level,c.completed_at,cert.verification_id,cert.status AS certificate_status FROM course_completions c LEFT JOIN learner_certificates cert ON cert.course_completion_id=c.id WHERE c.user_id=? ORDER BY c.level').bind(current.row.id).all();
  const policies=await env.DB.prepare('SELECT level,lesson_completion_percent,vocabulary_mastery_percent,writing_mastery_percent,final_exam_percent,policy_version FROM course_certification_policies').all();
  const completed=new Map((completions.results||[]).map(row=>[Number(row.level),row])),thresholds=new Map((policies.results||[]).map(row=>[Number(row.level),row]));
  const level=Number(current.row.hsk_level)||1;
  const levels=[],progressByLevel=await Promise.all([1,2,3,4].map(number=>certificationReadiness(env,current.row.id,number)));
  for(let number=1;number<=4;number++){
    const completion=completed.get(number),status=completion?'completed':number===level?'current':number<level?'available':'locked';
    const progress=progressByLevel[number-1];
    levels.push({level:number,status,completed_at:completion?Number(completion.completed_at):null,certificate_status:completion?.certificate_status||null,verification_id:completion?.verification_id||null,final_exam_available:!completion&&number<=level&&state?.status==='completed',completion_threshold_configured:thresholds.has(number),certification:progress});
  }
  return {current_level:level,placement:{status:state?.status||'completed',current_level:state?.current_level??null,recommended_level:state?.recommended_level??null,selected_level:state?.selected_level??null},levels,steps:[{id:'vocabulary',href:`#/words/level/${level}`},{id:'writing',href:`#/writing?level=${level}`},{id:'review',href:'#/review'},{id:'final_exam',href:`#/exam/${level}`}],notice:'SOY-INT course completion certificates require 100% verified vocabulary mastery and at least 85% in the final examination. They are not official HSK qualifications.'};
}

function reviewQuestions(targets,allRows,language){
  const pool=allRows.map(row=>approvedMeaning(row.payload,language)).filter(Boolean);
  const unique=[...new Set(pool)];if(unique.length<3)return null;
  const forgetLabel={en:"I don't remember",ru:'Я не помню',tg:'Дар ёд надорам'}[language];
  const questions=[];
  for(const row of targets){
    const answer=approvedMeaning(row.payload,language);if(!answer)return null;
    const wrong=shuffled(unique.filter(value=>value!==answer)).slice(0,2);if(wrong.length!==2)return null;
    const options=shuffled([answer,...wrong].map(text=>({id:crypto.randomUUID(),text})));
    const correct=options.find(option=>option.text===answer)?.id;
    options.push({id:'forgot',text:forgetLabel});
    questions.push({id:crypto.randomUUID(),word_id:row.word_id,hanzi:row.payload.hanzi,pinyin:row.payload.pinyin||'',options,correct_choice_id:correct});
  }
  return questions;
}
function publicReviewQuestions(questions){return questions.map(({id,hanzi,pinyin,options})=>({id,hanzi,pinyin,options}));}
async function handleReviewTest(request,env,current,url){
  const match=url.pathname.match(/^\/api\/v1\/review-tests\/([1-4])\/(start|submit)$/);
  if(!match)return null;
  if(request.method!=='POST')return json({error:'method_not_allowed'},405);
  if(!current.row.verified_at)return json({error:'email_not_verified'},403);
  if(request.headers.get('X-CSRF-Token')!==current.row.csrf_token)return json({error:'csrf_failed'},403);
  const level=Number(match[1]),action=match[2],at=now();
  const allowed=await writeAllowed(request,env,current.row.id,`review-${action}`,120,240);
  if(allowed===null)return json({error:'service_unavailable'},503);
  if(!allowed)return json({error:'rate_limited'},429);
  if(action==='start'){
    let session=await env.DB.prepare("SELECT * FROM review_sessions WHERE user_id=? AND level=? AND status='in_progress'").bind(current.row.id,level).first();
    if(session&&Number(session.expires_at)<=at){await env.DB.prepare("UPDATE review_sessions SET status='expired' WHERE id=? AND status='in_progress'").bind(session.id).run();session=null;}
    const allRows=await approvedCurriculumRows(env,level);
    if(!session){
      const mastered=await env.DB.prepare('SELECT word_id FROM current_vocabulary_mastery WHERE user_id=? AND level=? AND mastered=1 ORDER BY word_id').bind(current.row.id,level).all();
      const ids=(mastered.results||[]).map(row=>row.word_id);
      if(!ids.length)return json({error:'no_mastered_words'},409);
      if(ids.some(id=>!allRows.some(row=>row.word_id===id&&approvedMeaning(row.payload,current.row.language))))return json({error:'approved_translation_unavailable'},503);
      const id=crypto.randomUUID();
      try{await env.DB.prepare("INSERT INTO review_sessions(id,user_id,level,word_ids_json,cursor,status,created_at,expires_at) VALUES(?,?,?,?,0,'in_progress',?,?)").bind(id,current.row.id,level,JSON.stringify(ids),at,at+24*3600).run();session={id,user_id:current.row.id,level,word_ids_json:JSON.stringify(ids),cursor:0,status:'in_progress',expires_at:at+24*3600};}
      catch{session=await env.DB.prepare("SELECT * FROM review_sessions WHERE user_id=? AND level=? AND status='in_progress'").bind(current.row.id,level).first();if(!session)return json({error:'review_start_conflict'},409);}
    }
    const ids=JSON.parse(session.word_ids_json),cursor=Number(session.cursor);
    if(cursor>=ids.length)return json({error:'review_complete'},409);
    let attempt=await env.DB.prepare("SELECT * FROM review_attempts WHERE session_id=? AND status='in_progress' AND expires_at>? ORDER BY created_at DESC LIMIT 1").bind(session.id,at).first();
    if(!attempt){
      const targetIds=ids.slice(cursor,cursor+40),byId=new Map(allRows.map(row=>[row.word_id,row]));
      const targets=targetIds.map(id=>byId.get(id));if(targets.some(row=>!row))return json({error:'review_content_unavailable'},503);
      const questions=reviewQuestions(targets,allRows,['en','ru','tg'].includes(current.row.language)?current.row.language:'en');if(!questions)return json({error:'approved_translation_unavailable'},503);
      const id=crypto.randomUUID(),expires=Math.min(Number(session.expires_at),at+90*60);
      await env.DB.prepare("INSERT INTO review_attempts(id,session_id,user_id,level,status,questions_json,expires_at,created_at) VALUES(?,?,?,?,'in_progress',?,?,?)").bind(id,session.id,current.row.id,level,JSON.stringify(questions),expires,at).run();
      attempt={id,questions_json:JSON.stringify(questions),expires_at:expires};
    }
    return json({session_id:session.id,attempt_id:attempt.id,level,total:ids.length,completed:cursor,expires_at:Number(attempt.expires_at),questions:publicReviewQuestions(JSON.parse(attempt.questions_json))});
  }
  const body=await readJsonBody(request,60000);if(body===COURSE_BODY_TOO_LARGE)return json({error:'payload_too_large'},413);
  const attempt=body?.attempt_id?await env.DB.prepare('SELECT * FROM review_attempts WHERE id=? AND user_id=? AND level=?').bind(String(body.attempt_id),current.row.id,level).first():null;
  if(!attempt||attempt.status!=='in_progress')return json({error:'attempt_unavailable'},409);
  if(Number(attempt.expires_at)<=at)return json({error:'attempt_expired'},410);
  const questions=JSON.parse(attempt.questions_json),answers=body.answers;
  if(!Array.isArray(answers)||answers.length!==questions.length||new Set(answers.map(item=>item?.question_id)).size!==questions.length)return json({error:'invalid_answers'},422);
  const byId=new Map(questions.map(question=>[question.id,question]));let correct=0,incorrect=0,forgotten=0;const returnIds=[];
  for(const answer of answers){const question=byId.get(answer?.question_id);if(!question||!question.options.some(option=>option.id===answer.choice_id))return json({error:'invalid_answers'},422);if(answer.choice_id===question.correct_choice_id)correct++;else{returnIds.push(question.word_id);if(answer.choice_id==='forgot')forgotten++;else incorrect++;}}
  const result={total:questions.length,correct,incorrect,forgotten,returned_to_learning:returnIds};
  const saved=await env.DB.batch([
    env.DB.prepare("UPDATE review_attempts SET status='submitted',questions_json='[]',result_json=?,submitted_at=? WHERE id=? AND user_id=? AND status='in_progress' AND expires_at>?").bind(JSON.stringify(result),at,attempt.id,current.row.id,at),
    env.DB.prepare(`UPDATE current_vocabulary_mastery SET mastered=0,evidence_attempt_id=?,updated_at=? WHERE user_id=? AND level=? AND EXISTS(SELECT 1 FROM review_attempts a,json_each(a.result_json,'$.returned_to_learning') j WHERE a.id=? AND a.user_id=? AND a.status='submitted' AND a.result_json=? AND j.value=current_vocabulary_mastery.word_id)`).bind(attempt.id,at,current.row.id,level,attempt.id,current.row.id,JSON.stringify(result)),
    env.DB.prepare("INSERT OR IGNORE INTO learning_activity(user_id,source_kind,source_id,occurred_at) SELECT ?,'review',id,submitted_at FROM review_attempts WHERE id=? AND user_id=? AND status='submitted' AND result_json=?").bind(current.row.id,attempt.id,current.row.id,JSON.stringify(result)),
    env.DB.prepare("UPDATE review_sessions SET cursor=cursor+?,status=CASE WHEN cursor+? >= json_array_length(word_ids_json) THEN 'completed' ELSE 'in_progress' END WHERE id=? AND user_id=? AND status='in_progress' AND EXISTS(SELECT 1 FROM review_attempts WHERE id=? AND status='submitted' AND result_json=?)").bind(questions.length,questions.length,attempt.session_id,current.row.id,attempt.id,JSON.stringify(result))
  ]);
  if(!Number(saved[0]?.meta?.changes||0))return json({error:'attempt_unavailable'},409);
  const session=await env.DB.prepare('SELECT cursor,status,word_ids_json FROM review_sessions WHERE id=? AND user_id=?').bind(attempt.session_id,current.row.id).first();
  return json({ok:true,result,completed:Number(session.cursor),total:JSON.parse(session.word_ids_json).length,finished:session.status==='completed'});
}

export async function handleLearnerCourseApi(request,env,current,url){
  const path=url.pathname;
  const review=await handleReviewTest(request,env,current,url);if(review)return review;
  const evidence=await handleEvidenceApi(request,env,current,url);if(evidence)return evidence;
  if(path==='/api/v1/me/roadmap'&&request.method==='GET'){
    if(!current.row.verified_at)return json({error:'email_not_verified'},403);
    const result=await roadmap(env,current);return json({roadmap:result});
  }
  if(path==='/api/v1/me/certification-requirements'&&request.method==='GET'){
    if(!current.row.verified_at)return json({error:'email_not_verified'},403);
    const level=Number(url.searchParams.get('level'));
    if(!Number.isInteger(level)||level<1||level>4)return json({error:'invalid_level'},422);
    const readiness=await certificationReadiness(env,current.row.id,level);
    return readiness?json({level,certification:readiness}):json({error:'policy_unavailable'},503);
  }
  if(path==='/api/v1/me/certificates'&&request.method==='GET'){
    if(!current.row.verified_at)return json({error:'email_not_verified'},403);
    const rows=await env.DB.prepare(`SELECT verification_id,level,issued_at,status,revoked_at FROM learner_certificates WHERE user_id=? ORDER BY issued_at DESC LIMIT 100`).bind(current.row.id).all();
    return json({certificates:(rows.results||[]).map(row=>({verification_id:row.verification_id,level:Number(row.level),issued_at:Number(row.issued_at),status:row.status,revoked_at:row.revoked_at===null?null:Number(row.revoked_at),award_type:'SOY-INT course completion certificate',official_hsk_qualification:false}))});
  }
  const detail=path.match(/^\/api\/v1\/me\/certificates\/([A-Za-z0-9_-]{20,80})$/);
  if(detail&&request.method==='GET'){
    if(!current.row.verified_at)return json({error:'email_not_verified'},403);
    if(/^SOY-SLM-[A-F0-9]{32}$/.test(detail[1])){
      const certificate=await env.DB.prepare('SELECT certificate_number,level,issued_at,recipient_name FROM slm_certificates WHERE certificate_number=? AND user_id=?').bind(detail[1],current.row.id).first();
      return certificate?json({certificate:{...certificate,award_type:'SOY-INT course completion certificate',official_hsk_qualification:false}}):json({error:'certificate_not_found'},404);
    }
    const row=await env.DB.prepare(`SELECT c.verification_id,c.level,c.issued_at,c.status,c.revoked_at,u.display_name
      FROM learner_certificates c JOIN users u ON u.id=c.user_id WHERE c.verification_id=? AND c.user_id=?`).bind(detail[1],current.row.id).first();
    if(!row)return json({error:'certificate_not_found'},404);if(row.status!=='issued')return json({error:'certificate_revoked'},410);
    return json({certificate:{verification_id:row.verification_id,level:Number(row.level),issued_at:Number(row.issued_at),issued_to:row.display_name||'SOY-INT Student',status:row.status,award_type:'SOY-INT course completion certificate',official_hsk_qualification:false,verification_url:`https://soyint.org/#/certificates/verify/${row.verification_id}`}});
  }
  const exam=levelFromPath(path,'/api/v1/exams');if(!exam||!['POST'].includes(request.method))return null;
  if(!current.row.verified_at)return json({error:'email_not_verified'},403);
  if(request.headers.get('X-CSRF-Token')!==current.row.csrf_token)return json({error:'csrf_failed'},403);
  const limit=await writeAllowed(request,env,current.row.id,'final-exam',exam.action==='start'?8:12,exam.action==='start'?20:30);if(limit===null)return json({error:'service_unavailable'},503);if(!limit)return json({error:'rate_limited'},429);
  const onboarding=await env.DB.prepare('SELECT status FROM learner_onboarding WHERE user_id=?').bind(current.row.id).first();if(onboarding?.status!=='completed')return json({error:'onboarding_required'},409);
  if(exam.level>Number(current.row.hsk_level))return json({error:'course_level_not_selected'},403);
  if(exam.action==='start'){
    const completion=await env.DB.prepare('SELECT id FROM course_completions WHERE user_id=? AND level=?').bind(current.row.id,exam.level).first();if(completion)return json({error:'course_already_completed'},409);
    const active=await env.DB.prepare("SELECT id,questions_json,expires_at FROM final_exam_attempts WHERE user_id=? AND level=? AND status='in_progress' AND expires_at>? ORDER BY created_at DESC LIMIT 1").bind(current.row.id,exam.level,now()).first();
    let attempt=active;
    if(!attempt){
      const policy=await env.DB.prepare('SELECT policy_version FROM course_certification_policies WHERE level=?').bind(exam.level).first();
      if(policy?.policy_version==='3.0')return json({error:'examination_format_upgraded'},409);
      await env.DB.prepare("UPDATE final_exam_attempts SET status='expired',questions_json='[]' WHERE user_id=? AND status='in_progress' AND expires_at<=?").bind(current.row.id,now()).run();
      const bank=await env.DB.prepare('SELECT payload_json FROM curriculum_words WHERE level=? ORDER BY ordinal').bind(String(exam.level)).all();
      const questions=createPlacementQuestions(bank.results||[],exam.level,FINAL_EXAM_QUESTION_COUNT);if(!questions)return json({error:'validated_question_bank_unavailable'},503);
      const id=crypto.randomUUID(),at=now(),expires=at+90*60;
      try{await env.DB.prepare("INSERT INTO final_exam_attempts(id,user_id,level,bank_version,status,questions_json,expires_at,created_at) VALUES(?,?,?,?,'in_progress',?,?,?)").bind(id,current.row.id,exam.level,FINAL_EXAM_BANK_VERSION,JSON.stringify(questions),expires,at).run();attempt={id,questions_json:JSON.stringify(questions),expires_at:expires};}
      catch{attempt=await env.DB.prepare("SELECT id,questions_json,expires_at FROM final_exam_attempts WHERE user_id=? AND level=? AND status='in_progress' AND expires_at>? ORDER BY created_at DESC LIMIT 1").bind(current.row.id,exam.level,now()).first();if(!attempt)return json({error:'exam_start_failed'},503);}
    }
    const lang=current.row.language==='tg'?'tg':current.row.language==='ru'?'ru':'en';
    return json({attempt_id:attempt.id,level:exam.level,expires_at:Number(attempt.expires_at),question_count:FINAL_EXAM_QUESTION_COUNT,questions:publicPlacementQuestions(JSON.parse(attempt.questions_json),lang)});
  }
  const parsed=await readBoundedJson(request,4096);if(parsed.tooLarge)return json({error:'payload_too_large'},413);const body=parsed.value;if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.attempt_id!=='string'||!Array.isArray(body.answers)||body.answers.length!==FINAL_EXAM_QUESTION_COUNT)return json({error:'invalid_answers'},422);
  const attempt=await env.DB.prepare("SELECT id,questions_json,status,expires_at FROM final_exam_attempts WHERE id=? AND user_id=? AND level=?").bind(body.attempt_id,current.row.id,exam.level).first();
  if(!attempt||attempt.status!=='in_progress')return json({error:'exam_already_submitted'},409);
  if(Number(attempt.expires_at)<=now()){await env.DB.prepare("UPDATE final_exam_attempts SET status='expired',questions_json='[]' WHERE id=? AND status='in_progress'").bind(attempt.id).run();return json({error:'exam_expired'},410);}
  const questions=JSON.parse(attempt.questions_json),grade=gradePlacementQuestions(questions,body.answers);if(!grade)return json({error:'invalid_answers'},422);
  const policy=await env.DB.prepare('SELECT lesson_completion_percent,vocabulary_mastery_percent,writing_mastery_percent,final_exam_percent,policy_version FROM course_certification_policies WHERE level=?').bind(exam.level).first();
  const threshold=policy?Number(policy.final_exam_percent):null,examPassed=Number.isInteger(threshold)&&grade.correct*100>=grade.total*threshold,at=now();
  const certification=await certificationReadiness(env,current.row.id,exam.level,{score:grade.correct,total:grade.total});
  const eligible=Boolean(certification?.eligible),notice=!policy?'certification_policy_unavailable':eligible?'course_completed':!certification?.evidence_rules_approved?'evidence_rules_pending_approval':examPassed?'other_requirements_not_met':'threshold_not_met',result={score:grade.correct,total:grade.total,percent:Math.floor(grade.correct*10000/grade.total)/100,threshold_percent:threshold,passed:examPassed,course_completed:eligible,completion_threshold_configured:Boolean(policy),policy_version:policy?.policy_version||null,evidence_rule_version:certification?.evidence_rule_version||null,evidence_rules_approved:certification?.evidence_rules_approved||false,requirements:certification?.requirements||null,bank_version:FINAL_EXAM_BANK_VERSION};
  const writes=[env.DB.prepare("UPDATE final_exam_attempts SET status='submitted',questions_json='[]',result_json=?,score=?,total=?,threshold_percent=?,passed=?,submitted_at=? WHERE id=? AND user_id=? AND status='in_progress' AND expires_at>?").bind(JSON.stringify(result),grade.correct,grade.total,threshold,policy?Number(examPassed):null,at,attempt.id,current.row.id,at)];
  const completionId=crypto.randomUUID(),certificateId=crypto.randomUUID(),verificationId=`SOY-CERT-${b64url(crypto.getRandomValues(new Uint8Array(32)))}`;
  if(eligible){
    writes.push(env.DB.prepare('INSERT OR IGNORE INTO course_completions(id,user_id,level,final_exam_attempt_id,score,total,threshold_percent,completed_at,policy_version,requirements_json) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(completionId,current.row.id,exam.level,attempt.id,grade.correct,grade.total,threshold,at,policy.policy_version,JSON.stringify(certification.requirements)));
    writes.push(env.DB.prepare("INSERT OR IGNORE INTO learner_certificates(id,verification_id,user_id,course_completion_id,level,issued_at,status,template_version) SELECT ?,?,?,id,?,?,'issued','soyint-course-v1' FROM course_completions WHERE user_id=? AND level=? AND final_exam_attempt_id=?").bind(certificateId,verificationId,current.row.id,exam.level,at,current.row.id,exam.level,attempt.id));
    writes.push(env.DB.prepare("INSERT OR IGNORE INTO certificate_events(id,certificate_id,event,created_at) SELECT ?,id,'issued',? FROM learner_certificates WHERE verification_id=? AND status='issued'").bind(crypto.randomUUID(),at,verificationId));
  }
  writes.push(env.DB.prepare("INSERT OR IGNORE INTO learning_activity(user_id,source_kind,source_id,occurred_at) SELECT ?,'exam',id,submitted_at FROM final_exam_attempts WHERE id=? AND user_id=? AND status='submitted'").bind(current.row.id,attempt.id,current.row.id));
  const committed=await env.DB.batch(writes);if(!Number(committed[0]?.meta?.changes||0))return json({error:'exam_already_submitted'},409);
  const certificate=eligible?await env.DB.prepare('SELECT verification_id,level,issued_at FROM learner_certificates WHERE user_id=? AND level=?').bind(current.row.id,exam.level).first():null;
  return json({ok:true,result:{...result,certificate:certificate?{verification_id:certificate.verification_id,level:Number(certificate.level),issued_at:Number(certificate.issued_at)}:null,notice}});
}

export function validateCourseThreshold(value){const number=Number(value);return Number.isInteger(number)&&number>=1&&number<=100?number:null;}
