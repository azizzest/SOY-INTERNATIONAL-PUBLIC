import { assemblyQuestion, validAssemblyAnswer, gradeAssembly } from './slm-character-assembly.js';
import { WRITING_ASSETS } from './writing-assets.generated.js';
import { evaluateWriting, writingCharacters, validWritingCells } from './slm-handwriting.js';
import { persistDelayedResults } from './slm.js';
import { readBoundedJson } from './request-body.js';
import { verifiedLesson } from './slm-progression.js';
import { practiceReceipts } from './slm-writing-practice.js';

const sections=['hanzi_translation','pinyin_hanzi','independent_writing'];
const questionSections=questions=>questions.character_assembly?['hanzi_translation','pinyin_hanzi','character_assembly']:sections;
const allowedSection=section=>sections.includes(section)||section==='character_assembly';
// Lesson assessments do not include audio. Keep final and audio assessments
// independently gated, and validate server-owned writing receipts at start.
const learningProgressEnabled=env=>env.SLM_VERIFIED_LESSON_ASSESSMENTS_ENABLED==='true'||(env.SLM_PRACTICE_ASSESSMENT_ELIGIBILITY==='true'&&env.SLM_NON_REPLAYABLE_PROGRESS_ENABLED==='true');
const shuffle=items=>{const out=[...items];for(let i=out.length-1;i>0;i--){const j=crypto.getRandomValues(new Uint32Array(1))[0]%(i+1);[out[i],out[j]]=[out[j],out[i]];}return out;};
const meanings=(word,lang)=>{const rows=word[`meaning_${lang}`]||[];return rows.filter(x=>typeof x==='string'||['founder_approved','human_approved','verified','approved'].includes(String(x?.verification_status||'').toLowerCase())).map(x=>typeof x==='string'?x:x?.value).filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim());};
function questionsFor(words,lang,distractorWords=words,assembly=false){
  const all=words.map(w=>({word_id:w.word_id,hanzi:w.hanzi,pinyin:w.pinyin,meaning:meanings(w,lang)[0],character_assembly_v1:w.character_assembly_v1}));
  const distractors=distractorWords.map(w=>({word_id:w.word_id,hanzi:w.hanzi,pinyin:w.pinyin,meaning:meanings(w,lang)[0],character_assembly_v1:w.character_assembly_v1}));
  if(all.some(w=>!w.word_id||!w.hanzi||!w.pinyin||!w.meaning)||distractors.some(w=>!w.word_id||!w.hanzi||!w.pinyin||!w.meaning))return null;
  const A=shuffle(all).map(w=>{const pool=shuffle([...new Set(distractors.filter(x=>x.word_id!==w.word_id&&x.meaning!==w.meaning).map(x=>x.meaning))]).slice(0,3);if(pool.length<3)return null;const choices=shuffle([w.meaning,...pool]);return{word_id:w.word_id,prompt:w.hanzi,options:choices,answer:choices.indexOf(w.meaning)};});
  // Never put a same-Pinyin homophone among the choices for this prompt.
  const B=shuffle(all).map(w=>{const pool=shuffle([...new Set(distractors.filter(x=>x.word_id!==w.word_id&&x.hanzi!==w.hanzi&&x.pinyin.normalize('NFC').toLowerCase()!==w.pinyin.normalize('NFC').toLowerCase()).map(x=>x.hanzi))]);if(pool.length<3)return null;const options=shuffle([w.hanzi,...pool.slice(0,3)]);return{word_id:w.word_id,prompt:w.pinyin,options,answer:options.indexOf(w.hanzi)};});
  if(A.some(x=>!x)||A.some(q=>new Set(q.options).size!==4)||B.some(q=>new Set(q.options).size!==4))return null;
  if(assembly){
    const C=shuffle(all).map(assemblyQuestion);
    if(C.some(q=>!q))return null;
    return {hanzi_translation:A,pinyin_hanzi:B,character_assembly:C};
  }
  return{hanzi_translation:A,pinyin_hanzi:B,independent_writing:shuffle(all).map(w=>({word_id:w.word_id,hanzi:w.hanzi,prompt:w.pinyin,meaning:w.meaning}))};
}
const publicQuestions=q=>({...('character_assembly' in q?{independent_writing:[]}:{}),...Object.fromEntries(questionSections(q).map(section=>[section,q[section].map(({word_id,prompt,meaning,options,hanzi,assembly})=>({word_id,prompt,meaning,options,...(assembly?{assembly}:{}),...(section==='independent_writing'?{writing_cells:writingCharacters(hanzi).length}:{})}))]))});
function grade(questions,answers,threshold=.6){
  const active=questionSections(questions);
  const scores=Object.fromEntries(questions[active[2]].map(q=>[q.word_id,Object.fromEntries(active.map(section=>[section,false]))]));
  for(const section of active){const byWord=new Map(questions[section].map(q=>[q.word_id,q]));const received=answers[section]||{};for(const [wordId,q] of byWord){const answer=received[wordId];if(section==='independent_writing'){if(answer?.skip===true)continue;const refs=writingCharacters(q.hanzi);
      if(!answer?.cells||!validWritingCells(answer.cells))continue;
      const assets=refs.map(ch=>WRITING_ASSETS[ch]);if(assets.every(Boolean))scores[wordId][section]=evaluateWriting(answer.cells,assets,{guided:false}).outcome==='passed';
    }else if(section==='character_assembly'){scores[wordId][section]=gradeAssembly(answer,q);}
    else if(Number.isInteger(answer)&&answer===q.answer)scores[wordId][section]=true;}}
  const passed=Object.values(scores).filter(row=>active.every(s=>row[s])).length;return{words:scores,passed,total:Object.keys(scores).length,required:Math.ceil(Object.keys(scores).length*threshold)};
}
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','vary':'Cookie','x-content-type-options':'nosniff'}});
async function bodyJson(request){return (await readBoundedJson(request,240000)).value;}
function recognitionDetail(question, answer) {
  return {
    your_answer: Number.isInteger(answer) ? question.options[answer] ?? null : null,
    correct_answer: question.options[question.answer] ?? null
  };
}
export function resultDetails(questions,answers,score) {
  const active=questionSections(questions), sections={}, answers_by_word={};
  for(const section of active){
    let correct=0;
    for(const q of questions[section]){
      const answer=answers[section]?.[q.word_id];
      const passed=Boolean(score.words[q.word_id]?.[section]);
      if(passed)correct++;
      const detail=section==='character_assembly'
        ? {your_answer:Array.isArray(answer?.tile_ids)?answer.tile_ids.map(id=>q.assembly.tiles.find(t=>t.id===id)?.label||'').join(''):null,
           correct_answer:q.correct_tile_ids.map(id=>q.assembly.tiles.find(t=>t.id===id).label).join('')}
        : section==='independent_writing'? {your_answer:null,correct_answer:q.hanzi}
        : recognitionDetail(q,answer);
      (answers_by_word[q.word_id] ||= {})[section]={...detail,passed};
    }
    sections[section]={correct,total:questions[section].length};
  }
  return {sections,answers_by_word};
}
async function reviewTime(db, user, row) {
  const schedule = await db.prepare('SELECT eligible_at FROM slm_verified_retention_schedules WHERE user_id = ? AND level = ? AND lesson_id = ? AND initial_attempt_id = ?').bind(user, row.level, row.lesson_id, row.id).first();
  return schedule ? Number(schedule.eligible_at) : null;
}
async function view(db,user,row,data){const final=data.result||data;return{attempt_id:row.id,kind:row.kind,lesson_id:row.lesson_id,level:row.level,status:row.status,section:row.section,question_position:row.question_position,revision:row.revision,questions:publicQuestions(data.questions),answers:data.answers,result:row.status==='submitted'?{passed:final.passed,score:final.score,word_labels:final.word_labels,completed_at:final.completed_at,next_review_at:await reviewTime(db,user,row),...(final.score?resultDetails(data.questions,data.answers,final.score):{})}:null};}
const delayedResults=score=>Object.entries(score?.words||{}).map(([word_id,parts])=>({word_id,sections:Object.keys(parts).map(section=>({section,passed:Boolean(parts[section])}))}));
export async function handleSlmAssessment(request,env,current,url){
  if(!url.pathname.startsWith('/api/v1/slm/assessment'))return null;
  const db=env.DB,user=current.row.id,levelAllowed=n=>Number.isInteger(n)&&n>=1&&n<=Math.min(4,Number(current.row.hsk_level)||1);
  if(!current.row.verified_at)return reply({error:'email_not_verified'},403);
  if(request.method==='POST'&&url.pathname==='/api/v1/slm/assessments'){
    if(request.headers.get('X-CSRF-Token')!==current.row.csrf_token)return reply({error:'csrf_failed'},403);
    const body=await bodyJson(request),recoveryId=typeof body?.lesson_id==='string'&&/^recovery-[a-zA-Z0-9-]+$/.test(body.lesson_id),regularId=typeof body?.lesson_id==='string'&&/^hsk-[1-4]-(?:lesson|v2-lesson)-\d{3}$/.test(body.lesson_id);if(!body||!levelAllowed(body.level)||(!regularId&&!recoveryId)||!['initial','delayed'].includes(body.kind)||typeof body.idempotency_key!=='string'||!/^[-\w]{8,100}$/.test(body.idempotency_key)||(body.language!==undefined&&!['en','ru','tg'].includes(body.language)))return reply({error:'invalid_assessment'},422);
    const prior=await db.prepare('SELECT * FROM slm_assessment_attempts WHERE user_id=? AND idempotency_key=?').bind(user,body.idempotency_key).first();
    if(prior){if(prior.kind==='delayed'&&!learningProgressEnabled(env))return reply({error:'assessment_unavailable'},503);if(prior.progression_version!==1)return reply({error:'idempotency_conflict'},409);const data=JSON.parse(prior.result_json||'{}');return reply(await view(db,user,prior,data));}
    // A client completion marker alone is not assessment eligibility.
    if(!learningProgressEnabled(env))return reply({error:'assessment_unavailable'},503);
    if(!await verifiedLesson(db,user,body.level,body.lesson_id)){
      const completed=await db.prepare("SELECT 1 FROM slm_learning_sessions WHERE user_id=? AND level=? AND lesson_id=? AND status='completed' LIMIT 1").bind(user,body.level,body.lesson_id).first();
      return reply({error:completed?'writing_practice_required':'lesson_incomplete'},409);
    }
    if(recoveryId){const owned=await db.prepare("SELECT 1 AS ok FROM slm_recovery_lessons WHERE id=? AND user_id=? AND level=? AND status='completed'").bind(body.lesson_id,user,body.level).first();if(!owned)return reply({error:'recovery_unavailable'},404);}
    let completed;
    if(body.kind==='initial'){completed=await db.prepare("SELECT s.id FROM slm_learning_sessions s WHERE user_id=? AND level=? AND lesson_id=? AND status='completed' AND EXISTS(SELECT 1 FROM json_each(s.answers_json) WHERE json_extract(value,'$.phase')='complete') ORDER BY updated_at DESC LIMIT 1").bind(user,body.level,body.lesson_id).first();if(!completed)return reply({error:'lesson_incomplete'},409);}
    const words=await db.prepare(`SELECT m.word_id,m.public_payload_json FROM slm_lesson_words w JOIN slm_curriculum_memberships m ON m.level=w.level AND m.word_id=w.word_id WHERE w.level=? AND w.lesson_id=? ORDER BY w.ordinal`).bind(body.level,body.lesson_id).all();
    if((recoveryId?words.results.length<1||words.results.length>10:words.results.length<9||words.results.length>11)||words.results.some(row=>!row.public_payload_json))return reply({error:'lesson_unavailable'},404);
    if(body.kind==='initial'){
      const receipts=await practiceReceipts(db,user,completed.id);
      if(words.results.some(word=>Number(receipts[word.word_id]?.guided||0)<3))return reply({error:'writing_practice_required'},409);
    }
    if(body.kind==='delayed'){
      const schedule=await db.prepare("SELECT * FROM slm_verified_retention_schedules WHERE user_id=? AND level=? AND lesson_id=? AND status='scheduled'").bind(user,body.level,body.lesson_id).first();
      if(!schedule)return reply({error:'assessment_unavailable'},404);
      if(Number(schedule.eligible_at)>Math.floor(Date.now()/1000))return reply({error:'assessment_not_eligible'},403);
    }
    const lang=body.language||(['en','ru','tg'].includes(current.row.language)?current.row.language:'en');
    const lessonWords=words.results.map(row=>({...JSON.parse(row.public_payload_json),word_id:row.word_id}));
    const poolRows=await db.prepare('SELECT word_id,public_payload_json FROM slm_curriculum_memberships WHERE level=? AND public_payload_json IS NOT NULL').bind(body.level).all();
    const pool=(poolRows.results||[]).map(row=>({...JSON.parse(row.public_payload_json),word_id:row.word_id}))
      .filter(word=>word.word_id && typeof word.hanzi==='string' && typeof word.pinyin==='string' && meanings(word,lang).length);
    const questions=questionsFor(lessonWords,lang,pool,env.SLM_CHARACTER_ASSEMBLY_V1_ENABLED==='true');
    if(!questions)return reply({error:'assessment_options_unavailable'},409);
    const id=crypto.randomUUID(),at=Math.floor(Date.now()/1000),initial={section:sections[0],question_position:0,revision:1,answers:Object.fromEntries(questionSections(questions).map(section=>[section,{}]))};
    const create=db.prepare(`INSERT INTO slm_assessment_attempts(id,user_id,level,lesson_id,kind,status,idempotency_key,result_json,created_at,section,question_position,revision,progression_version) VALUES(?,?,?,?,?,'in_progress',?,?,?,?,?,?,1) ON CONFLICT(user_id,idempotency_key) DO NOTHING`).bind(id,user,body.level,body.lesson_id,body.kind,body.idempotency_key,JSON.stringify({questions,...initial}),at,sections[0],0,1);
    const saved=body.kind==='delayed'?await db.batch([create,db.prepare("UPDATE slm_verified_retention_schedules SET status='in_progress',delayed_attempt_id=? WHERE user_id=? AND level=? AND lesson_id=? AND eligible_at<=? AND status='scheduled' AND delayed_attempt_id IS NULL").bind(id,user,body.level,body.lesson_id,at)]):[await create.run()];
    if(!Number(saved[0]?.meta?.changes||0))return reply({error:'assessment_conflict'},409);
    if(body.kind==='delayed'&&!Number(saved[1]?.meta?.changes||0)){await db.prepare("UPDATE slm_assessment_attempts SET status='expired' WHERE id=? AND user_id=?").bind(id,user).run();return reply({error:'assessment_already_claimed'},409);}
    const row=await db.prepare('SELECT * FROM slm_assessment_attempts WHERE id=? AND user_id=?').bind(id,user).first();return reply(await view(db,user,row,JSON.parse(row.result_json)),201);
  }
  if(request.method==='GET'&&url.pathname==='/api/v1/slm/assessment'){
    const id=url.searchParams.get('attempt_id');const row=await db.prepare('SELECT * FROM slm_assessment_attempts WHERE id=? AND user_id=?').bind(id,user).first();
    if(!row)return reply({error:'assessment_unavailable'},404);
    if(row.kind==='delayed'&&!learningProgressEnabled(env))return reply({error:'assessment_unavailable'},503);
    // Even if a schedule row is later edited, delayed eligibility is checked against the immutable timestamp.
    if(row.kind==='delayed'){const schedule=await db.prepare('SELECT eligible_at FROM slm_verified_retention_schedules WHERE user_id=? AND level=? AND lesson_id=? AND delayed_attempt_id=?').bind(user,row.level,row.lesson_id,row.id).first();if(!schedule||Number(schedule.eligible_at)>Math.floor(Date.now()/1000))return reply({error:'assessment_not_eligible'},403);}
    return reply(await view(db,user,row,JSON.parse(row.result_json||'{}')));
  }
  if(request.method==='PUT'&&url.pathname==='/api/v1/slm/assessment'){
    if(request.headers.get('X-CSRF-Token')!==current.row.csrf_token)return reply({error:'csrf_failed'},403);
    const body=await bodyJson(request);if(!body||typeof body.attempt_id!=='string'||!Number.isInteger(body.expected_revision)||!allowedSection(body.section)||typeof body.word_id!=='string')return reply({error:'invalid_answer'},422);
    const row=await db.prepare("SELECT * FROM slm_assessment_attempts WHERE id=? AND user_id=? AND status='in_progress'").bind(body.attempt_id,user).first();if(!row)return reply({error:'assessment_unavailable'},404);
    if(row.kind==='delayed'&&!learningProgressEnabled(env))return reply({error:'assessment_unavailable'},503);
    if(row.progression_version!==1)return reply({error:'assessment_unavailable'},409);
    if(Number(row.revision)!==body.expected_revision)return reply({error:'revision_conflict'},409);
    const data=JSON.parse(row.result_json),question=data.questions[body.section]?.find(q=>q.word_id===body.word_id);if(!question)return reply({error:'invalid_answer'},422);
    if(body.section==='character_assembly'){if(!validAssemblyAnswer(body.answer,question))return reply({error:'invalid_answer'},422);data.answers[body.section][body.word_id]={tile_ids:body.answer.tile_ids};}
    else if(body.section==='independent_writing'){if(body.answer?.skip!==true&&(!Array.isArray(body.answer?.cells)||!validWritingCells(body.answer.cells)))return reply({error:'invalid_handwriting'},422);data.answers[body.section][body.word_id]=body.answer.skip===true?{skip:true}:{cells:body.answer.cells};}
    else {if(!Number.isInteger(body.answer)||body.answer<0||body.answer>=question.options.length)return reply({error:'invalid_answer'},422);data.answers[body.section][body.word_id]=body.answer;}
    const position=Number.isInteger(body.question_position)?body.question_position:row.question_position;
    const saved=await db.prepare(`UPDATE slm_assessment_attempts SET result_json=?,section=?,question_position=?,revision=revision+1 WHERE id=? AND user_id=? AND status='in_progress' AND revision=?`).bind(JSON.stringify(data),body.section,position,row.id,user,body.expected_revision).run();
    if(!Number(saved.meta?.changes||0))return reply({error:'revision_conflict'},409);
    const latest=await db.prepare('SELECT * FROM slm_assessment_attempts WHERE id=?').bind(row.id).first();return reply(await view(db,user,latest,data));
  }
  if(request.method==='POST'&&url.pathname==='/api/v1/slm/assessment/submit'){
    if(request.headers.get('X-CSRF-Token')!==current.row.csrf_token)return reply({error:'csrf_failed'},403);
    const body=await bodyJson(request);const row=body&&await db.prepare('SELECT * FROM slm_assessment_attempts WHERE id=? AND user_id=?').bind(body.attempt_id,user).first();if(!row)return reply({error:'assessment_unavailable'},404);
    if(row.kind==='delayed'&&!learningProgressEnabled(env))return reply({error:'assessment_unavailable'},503);
    if(row.progression_version!==1)return reply({error:'assessment_unavailable'},409);
    if(row.status==='submitted'){const stored=JSON.parse(row.result_json||'{}'),saved=stored.result||stored;if(row.kind==='delayed')await persistDelayedResults(db,row.id,delayedResults(saved.score),Math.floor(Date.now()/1000));return reply({attempt_id:row.id,passed:saved.passed,score:saved.score,word_labels:saved.word_labels,completed_at:saved.completed_at,...(saved.sections?{sections:saved.sections,answers_by_word:saved.answers_by_word}:{}),next_review_at:await reviewTime(db,user,row),duplicate:true});}
    if(row.status!=='in_progress')return reply({error:'assessment_unavailable'},409);
    const data=JSON.parse(row.result_json),scored=grade(data.questions,data.answers,row.kind==='delayed'?.9:.6),passed=scored.passed>=scored.required,at=Math.floor(Date.now()/1000);
    const word_labels=data.questions[questionSections(data.questions)[2]].map(({word_id,hanzi,prompt,meaning,correct_tile_ids,assembly})=>({word_id,hanzi:hanzi||correct_tile_ids?.map(id=>assembly.tiles.find(t=>t.id===id).label).join(''),pinyin:prompt,meaning}));
    const result={score:scored,passed,word_labels,completed_at:at,...resultDetails(data.questions,data.answers,scored)};
    const statements=[db.prepare("UPDATE slm_assessment_attempts SET status='submitted',passed=?,submitted_at=?,result_json=?,revision=revision+1 WHERE id=? AND user_id=? AND status='in_progress'").bind(Number(passed),at,JSON.stringify({...data,result}),row.id,user)];
    for(const [wordId,parts] of Object.entries(scored.words))for(const section of questionSections(data.questions))statements.push(db.prepare('INSERT INTO slm_assessment_word_results(attempt_id,word_id,section,passed,result_json) VALUES(?,?,?,?,?) ON CONFLICT(attempt_id,word_id,section) DO NOTHING').bind(row.id,wordId,section,Number(parts[section]),JSON.stringify({server_graded:true})));
    if(row.kind==='initial'&&passed)statements.push(db.prepare(`INSERT OR IGNORE INTO slm_verified_retention_schedules(user_id,level,lesson_id,initial_attempt_id,first_passed_at,eligible_at)
      SELECT user_id,level,lesson_id,id,submitted_at,submitted_at+604800 FROM slm_assessment_attempts WHERE id=? AND kind='initial' AND status='submitted' AND passed=1`).bind(row.id));
    const saved=await db.batch(statements);if(!Number(saved[0]?.meta?.changes||0)){const completed=await db.prepare('SELECT result_json FROM slm_assessment_attempts WHERE id=? AND user_id=? AND status=\'submitted\'').bind(row.id,user).first();if(!completed)return reply({error:'assessment_already_submitted'},409);const stored=JSON.parse(completed.result_json),result=stored.result||stored;if(row.kind==='delayed')await persistDelayedResults(db,row.id,delayedResults(result.score),Math.floor(Date.now()/1000));return reply({attempt_id:row.id,passed:result.passed,score:result.score,word_labels:result.word_labels,completed_at:result.completed_at,...(result.sections?{sections:result.sections,answers_by_word:result.answers_by_word}:{}),next_review_at:await reviewTime(db,user,row),duplicate:true});}
    if(row.kind==='delayed')await persistDelayedResults(db,row.id,delayedResults(scored),at);
    return reply({attempt_id:row.id,passed,score:scored,word_labels,completed_at:at,...resultDetails(data.questions,data.answers,scored),next_review_at:await reviewTime(db,user,row)});
  }
  return reply({error:'not_found'},404);
}
export { questionsFor, publicQuestions, grade, sections, questionSections, allowedSection };
