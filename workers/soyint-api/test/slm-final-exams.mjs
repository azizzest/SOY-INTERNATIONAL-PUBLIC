import { seedVerifiedSession } from './helpers/verified-progression.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WRITING_ASSETS } from '../src/writing-assets.generated.js';
import { finalExamEligibility, finalExamSampleSize } from '../src/slm-final-exams.js';
import { digest, fetch as workerFetch } from '../src/index.js';

const files=['0001_initial.sql','0002_admin_auth.sql','0003_admin_management.sql','0004_private_curriculum.sql','0005_admin_private_documents.sql','0006_university_catalog.sql','0007_university_public_filters.sql','0008_university_admissions_costs.sql','0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql','0011_learner_onboarding_placement.sql','0012_course_certificates.sql','0013_official_certification_standard.sql','0014_server_verified_course_evidence.sql','0015_certification_policy_v2.sql','0016_learning_social.sql','0017_slm_learning_persistence.sql','0018_slm_published_vocabulary.sql','0019_slm_assessment_revision.sql','0020_slm_word_level_mastery.sql','0021_slm_recovery_lesson_flow.sql','0022_slm_final_exams.sql','0023_slm_integration_indexes.sql','0061_non_replayable_progress.sql'];
const origin='https://soyint.test';
test('dynamic exam samples match distinct canonical HSK 1–4 curriculum sizes',()=>{
  const actual=[];for(let level=1;level<=4;level++){const words=JSON.parse(readFileSync(resolve(`../../apps/chai/public/curriculum/v1/hsk-${level}.json`),'utf8')).records;actual.push(finalExamSampleSize(new Set(words.map(word=>word.word_id)).size));}
  assert.deepEqual(actual,[96,65,161,339]);
});
test('final-exam eligibility aggregates regular lesson evidence in one query and ignores optional recovery lessons',async()=>{
  const local=new D1(),sqlite=local.sqlite,user='aggregate-owner',at=1000;
  sqlite.prepare('INSERT INTO users(id,email,password_hash,password_salt,hsk_level,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(user,'aggregate@example.invalid','hash','salt',4,at,at,at);
  sqlite.prepare('INSERT INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)').run('aggregate-word','{}');
  sqlite.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal,public_payload_json) VALUES(2,?,0,?)').run('aggregate-word','{}');
  for(let index=0;index<80;index++){
    const lesson=`aggregate-${index}`,initial=`aggregate-initial-${index}`,delayed=`aggregate-delayed-${index}`;
    sqlite.prepare('INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(2,?,?,?,?,?)').run(lesson,index,'Lesson','Урок','Дарс');
    sqlite.prepare('INSERT INTO slm_lesson_words(level,lesson_id,word_id,ordinal) VALUES(2,?,?,0)').run(lesson,'aggregate-word');
    sqlite.prepare("INSERT INTO slm_learning_sessions(id,user_id,client_key,level,lesson_id,answers_json,status,created_at,updated_at) VALUES(?,?,?,?,?,'[{\"phase\":\"complete\"}]','completed',?,?)").run(`aggregate-session-${index}`,user,`aggregate-key-${index}`,2,lesson,at,at);
    sqlite.prepare("INSERT INTO slm_assessment_attempts(id,user_id,level,lesson_id,kind,status,idempotency_key,passed,created_at,submitted_at,progression_version) VALUES(?,?,2,?,'initial','submitted',?,1,?,?,1)").run(initial,user,lesson,initial,at,at);
    sqlite.prepare("INSERT INTO slm_assessment_attempts(id,user_id,level,lesson_id,kind,status,idempotency_key,passed,created_at,submitted_at,progression_version) VALUES(?,?,2,?,'delayed','submitted',?,1,?,?,1)").run(delayed,user,lesson,delayed,at,at);
    seedVerifiedSession(sqlite,`aggregate-session-${index}`);
    sqlite.prepare("INSERT INTO slm_verified_retention_schedules(user_id,level,lesson_id,initial_attempt_id,first_passed_at,eligible_at,status,delayed_attempt_id) VALUES(?,?,?,?,?,?,'completed',?)").run(user,2,lesson,initial,at,at+604800,delayed);
  }
  sqlite.prepare('INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg,is_recovery) VALUES(2,?,?,?,?,?,1)').run('recovery-optional',80,'Recovery','Повторение','Барқарорсозӣ');
  let calls=0,prepare=local.prepare.bind(local);local.prepare=(sql=>{calls++;return prepare(sql);});
  const readiness=await finalExamEligibility(local,user,2);
  assert.deepEqual(readiness,{eligible:true,lessons_total:80,lessons_completed:80,mandatory_assessments_passed:80});assert.equal(calls,1);
  const indexes=sqlite.prepare('PRAGMA index_list(slm_final_exams)').all().map(row=>row.name);assert.ok(indexes.includes('slm_final_exam_history_idx'));
  sqlite.exec(readFileSync(resolve('migrations/rollback/0023_slm_integration_indexes.sql'),'utf8'));
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='index' AND name='slm_final_exam_history_idx'").get().n,0);assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM slm_learning_sessions WHERE user_id=?').get(user).n,80);sqlite.close();
});
class D1 { constructor(){this.sqlite=new DatabaseSync(':memory:');this.sqlite.exec('PRAGMA foreign_keys=ON');for(const file of files)this.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));} prepare(sql){return new Stmt(this,sql);} batch(stmts){this.sqlite.exec('BEGIN');try{const out=stmts.map(s=>s.run());this.sqlite.exec('COMMIT');return out;}catch(e){this.sqlite.exec('ROLLBACK');throw e;}} }
class Stmt {constructor(db,sql,values=[]){this.db=db;this.sql=sql;this.values=values;}bind(...v){this.values=v;return this;}first(){return this.db.sqlite.prepare(this.sql).get(...this.values)||null;}all(){return{results:this.db.sqlite.prepare(this.sql).all(...this.values)};}run(){const r=this.db.sqlite.prepare(this.sql).run(...this.values);return{meta:{changes:Number(r.changes)}};}}
const env={DB:new D1(),WEB_ORIGIN:origin,REGISTRATION_ENABLED:'false',LEGAL_APPROVED:'false',RATE_LIMIT_SECRET:'slm-final-test-secret',SLM_PRACTICE_ASSESSMENT_ELIGIBILITY:'true',SLM_NON_REPLAYABLE_PROGRESS_ENABLED:'true'};
const now=Math.floor(Date.now()/1000),db=env.DB.sqlite;
function req(path,{method='GET',body,cookie='',csrf=''}={}){return new Request(`${origin}${path}`,{method,headers:{Origin:origin,'Sec-Fetch-Site':'same-origin',...(body===undefined?{}:{'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});}
const call=(path,options)=>workerFetch(req(path,options),env);
async function addUser(id){const token=`token-${id}`,csrf=`csrf-${id}`;db.prepare('INSERT INTO users(id,email,password_hash,password_salt,hsk_level,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(id,`${id}@example.invalid`,'hash','salt',2,now,now,now);db.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(token),id,csrf,now+7200,now,now);return{id,cookie:`soyint_session=${token}`,csrf};}
function seedCurriculum(count=40){const chars=Object.keys(WRITING_ASSETS).filter(c=>!/[^\p{Unified_Ideograph}]/u.test(c)).slice(0,count);db.prepare("INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(2,'hsk-2-lesson-001',0,'Lesson','Урок','Дарс')").run();chars.forEach((hanzi,i)=>{const id=`FINAL-${String(i).padStart(3,'0')}`,payload={hanzi,pinyin:`syllable${i}`,meaning_en:[{value:`meaning ${i}`,verification_status:'founder_approved'}],meaning_ru:[{value:`значение ${i}`,verification_status:'founder_approved'}],meaning_tg:[{value:`маъно ${i}`,verification_status:'founder_approved'}]};db.prepare('INSERT INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)').run(id,JSON.stringify(payload));db.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal,public_payload_json) VALUES(2,?,?,?)').run(id,i,JSON.stringify(payload));db.prepare('INSERT INTO slm_lesson_words(level,lesson_id,word_id,ordinal) VALUES(2,\'hsk-2-lesson-001\',?,?)').run(id,i);});return chars.map((_,i)=>`FINAL-${String(i).padStart(3,'0')}`);}
function completeRequiredEvidence(user,target=db){const lesson='hsk-2-lesson-001',initial='initial-pass-'+user,delayed='delayed-pass-'+user,at=Math.floor(Date.now()/1000);target.prepare("INSERT INTO slm_learning_sessions(id,user_id,client_key,level,lesson_id,answers_json,status,created_at,updated_at) VALUES(?,?,?,?,?,'[{\"phase\":\"complete\"}]','completed',?,?)").run(`session-${user}`,user,`session-key-${user}`,2,lesson,at,at);target.prepare("INSERT INTO slm_assessment_attempts(id,user_id,level,lesson_id,kind,status,idempotency_key,result_json,passed,created_at,submitted_at,progression_version) VALUES(?,?,2,?,'initial','submitted',?,'{}',1,?,?,1)").run(initial,user,lesson,initial,at,at);target.prepare("INSERT INTO slm_assessment_attempts(id,user_id,level,lesson_id,kind,status,idempotency_key,result_json,passed,created_at,submitted_at,progression_version) VALUES(?,?,2,?,'delayed','submitted',?,'{}',1,?,?,1)").run(delayed,user,lesson,delayed,at,at);seedVerifiedSession(target,`session-${user}`);target.prepare("INSERT INTO slm_verified_retention_schedules(user_id,level,lesson_id,initial_attempt_id,first_passed_at,eligible_at,status,delayed_attempt_id) VALUES(?,?,?,?,?,?,'completed',?)").run(user,2,lesson,initial,at,at+604800,delayed);}

test('new final exams remain fail-closed when client completion is the only lesson-progress authority',async()=>{
  const closedEnv={...env,DB:new D1()};delete closedEnv.SLM_PRACTICE_ASSESSMENT_ELIGIBILITY;delete closedEnv.SLM_NON_REPLAYABLE_PROGRESS_ENABLED;const target=closedEnv.DB.sqlite,ownerId='practice-final-gated',token='practice-final-gated-token',csrf='practice-final-gated-csrf',at=Math.floor(Date.now()/1000);
  target.prepare('INSERT INTO users(id,email,password_hash,password_salt,hsk_level,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(ownerId,'practice-final-gated@example.invalid','hash','salt',2,at,at,at);
  target.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(token),ownerId,csrf,at+7200,at,at);
  target.prepare("INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(2,'hsk-2-lesson-001',0,'Lesson','Урок','Дарс')").run();
  completeRequiredEvidence(ownerId,target);
  const response=await workerFetch(req('/api/v1/slm/final-exams',{method:'POST',cookie:`soyint_session=${token}`,csrf,body:{level:2,language:'en',idempotency_key:randomUUID()}}),closedEnv);
  assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'exam_unavailable'});
  assert.equal(target.prepare('SELECT COUNT(*) n FROM slm_final_exams WHERE user_id=?').get(ownerId).n,0);target.close();
});

test('final-exam route cancels an oversized unknown-length streamed request',async()=>{
  const id='oversized-final-body',token='oversized-final-token',csrf='oversized-final-csrf';db.prepare('INSERT INTO users(id,email,password_hash,password_salt,hsk_level,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(id,'oversized-final@example.invalid','hash','salt',2,now,now,now);db.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(token),id,csrf,now+3600,now,now);
  let canceled=false;const request=new Request(`${origin}/api/v1/slm/final-exams`,{method:'POST',headers:{Origin:origin,'Sec-Fetch-Site':'same-origin','Content-Type':'application/json',Cookie:`soyint_session=${token}`,'X-CSRF-Token':csrf},body:new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(5001));},cancel(){canceled=true;}},{highWaterMark:0}),duplex:'half'});
  const response=await workerFetch(request,env);assert.equal(response.status,422);assert.equal(canceled,true);assert.equal(db.prepare('SELECT COUNT(*) n FROM slm_final_exams WHERE user_id=?').get(id).n,0);
});
function assertNoScoringMaterialInQuestions(value,path='questions'){
  const forbidden=new Set(['answer','answer_index','correct','correct_choice','correct_choice_id','correct_index','is_correct','score','scoring']);
  const visit=(node,at)=>{
    if(Array.isArray(node)){node.forEach((item,index)=>visit(item,`${at}[${index}]`));return;}
    if(!node||typeof node!=='object')return;
    for(const [key,child] of Object.entries(node)){
      assert.equal(forbidden.has(key.toLowerCase()),false,`unexpected scoring field ${at}.${key}`);
      visit(child,`${at}.${key}`);
    }
  };
  visit(value,path);
}

test('SLM final exam enforces eligibility, owner isolation, resumable randomized attempts, section/word thresholds, and immutable certificates',async()=>{
  const ids=seedCurriculum(),owner=await addUser('final-owner'),other=await addUser('final-other'),deviceToken='final-owner-second-device';db.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(deviceToken),owner.id,'final-owner-device-csrf',now+7200,now,now);
  let response=await call('/api/v1/slm/final-exams',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,language:'en',idempotency_key:'ineligible-start-1'}});assert.equal(response.status,403);assert.equal((await response.json()).error,'exam_ineligible');
  completeRequiredEvidence(owner.id);const start=()=>call('/api/v1/slm/final-exams',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,language:'tg',idempotency_key:'final-start-key-01'}});
  const starts=await Promise.all([start(),start()]);assert.deepEqual(starts.map(r=>r.status).sort(),[200,201]);let exam=await starts.find(r=>r.status===201).json();assert.equal(exam.status,'in_progress');assert.equal(exam.questions.hanzi_translation.length,12);assert.equal(exam.questions.pinyin_hanzi.length,12);assert.equal(exam.questions.independent_writing.length,12);assertNoScoringMaterialInQuestions(exam.questions);assert.equal(new Set(JSON.parse(db.prepare('SELECT selected_words_json FROM slm_final_exams WHERE id=?').get(exam.attempt_id).selected_words_json)).size,12);
  const first=exam.questions.hanzi_translation[0];let revision=exam.revision;response=await call('/api/v1/slm/final-exams/answer',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:exam.attempt_id,expected_revision:revision,section:'hanzi_translation',word_id:first.word_id,answer:0,cursor_section:'hanzi_translation',cursor_position:1}});assert.equal(response.status,200);revision=(await response.json()).revision;
  const resumed=await call(`/api/v1/slm/final-exams?attempt_id=${exam.attempt_id}`,{cookie:`soyint_session=${deviceToken}`});assert.equal(resumed.status,200);const restored=await resumed.json();assert.deepEqual(restored.questions,exam.questions);assertNoScoringMaterialInQuestions(restored.questions);assert.equal(restored.answers.hanzi_translation[first.word_id],0);assert.equal(restored.question_position,1);assert.equal(restored.section,'hanzi_translation');const forbidden=await call(`/api/v1/slm/final-exams?attempt_id=${exam.attempt_id}`,{cookie:other.cookie});assert.equal(forbidden.status,404);exam=restored;
  const save=async(section,q,answer)=>{const r=await call('/api/v1/slm/final-exams/answer',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:exam.attempt_id,expected_revision:revision,section,word_id:q.word_id,answer}});assert.equal(r.status,200);revision=(await r.json()).revision;};
  const snapshot=db.prepare('SELECT result_json FROM slm_final_exams WHERE id=?').get(exam.attempt_id),privateQs=JSON.parse(snapshot.result_json).questions,correctWords=11;
  for(const section of ['hanzi_translation','pinyin_hanzi'])for(const [i,q] of privateQs[section].entries())await save(section,q,(section==='hanzi_translation'||section==='pinyin_hanzi')?q.answer:null);
  for(const [i,q] of privateQs.independent_writing.entries()){
    const cells=i<correctWords?[...q.hanzi].map(ch=>WRITING_ASSETS[ch].medians.map(stroke=>stroke.map(([x,y])=>[Math.round(x/1024*1000),Math.round((900-y)/1024*1000)]))):[...q.hanzi].map(()=>[]);
    await save('independent_writing',q,{cells});
  }
  response=await call('/api/v1/slm/final-exams/submit',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:exam.attempt_id}});assert.equal(response.status,200);let submitted=await response.json();assert.equal(submitted.result.passed,true);assert.equal(submitted.result.overall.correct,11);assert.equal(submitted.result.overall.required,11);for(const section of Object.values(submitted.result.sections)){assert.equal(section.required,11);assert.ok(section.correct>=11);}
  const duplicate=await call('/api/v1/slm/final-exams/submit',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:exam.attempt_id}});assert.equal((await duplicate.json()).result.completed_at,submitted.result.completed_at);
  const issue=()=>call('/api/v1/slm/certificates',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{exam_id:exam.attempt_id,first_name:'Меҳрона',last_name:'王·Sultonov',confirm:true}});const issuedCalls=await Promise.all([issue(),issue()]);assert.deepEqual(issuedCalls.map(r=>r.status).sort(),[200,201]);const cert=(await issuedCalls.find(r=>r.status===201).json()).certificate;assert.equal(cert.recipient_name,'Меҳрона 王·Sultonov');assert.equal((await issuedCalls.find(r=>r.status===200).json()).certificate.id,cert.id);assert.equal(db.prepare('SELECT COUNT(*) n FROM slm_certificates WHERE user_id=?').get(owner.id).n,1);
  const own=await call(`/api/v1/slm/certificates/${cert.id}`,{cookie:owner.cookie});assert.equal(own.status,200);const notOwner=await call(`/api/v1/slm/certificates/${cert.id}`,{cookie:other.cookie});assert.equal(notOwner.status,404);assert.throws(()=>db.prepare("UPDATE slm_certificates SET recipient_name='changed' WHERE id=?").run(cert.id),/certificate_immutable/);
  const passedRestore=await call('/api/v1/slm/final-exams',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,language:'en',idempotency_key:'new-device-restore-1'}});assert.equal((await passedRestore.json()).attempt_id,exam.attempt_id);assert.equal(ids.length,40);
});

test('final-exam restoration preserves a historical submitted result even if it predates question snapshots',async()=>{
  const legacy=await addUser('final-legacy-result'),result={passed:true,overall:{correct:9,total:10,required:9,percent:90},sections:{hanzi_translation:{correct:9,total:10,required:9,percent:90},pinyin_hanzi:{correct:9,total:10,required:9,percent:90},independent_writing:{correct:9,total:10,required:9,percent:90}},completed_at:now};
  db.prepare("INSERT INTO slm_final_exams(id,user_id,level,idempotency_key,status,selected_words_json,result_json,passed,created_at,submitted_at) VALUES(?,?,2,'legacy-final-key','submitted','[]',?,1,?,?)").run('legacy-final-result',legacy.id,JSON.stringify({result}),now,now);
  const blocked=await call('/api/v1/slm/final-exams',{method:'POST',cookie:legacy.cookie,csrf:legacy.csrf,body:{level:2,language:'en',idempotency_key:'legacy-final-reopen'}});assert.equal(blocked.status,403);const response=await call('/api/v1/slm/final-exams?attempt_id=legacy-final-result',{cookie:legacy.cookie});assert.equal(response.status,200);const restored=await response.json();assert.deepEqual(restored.result,result);for(const section of ['hanzi_translation','pinyin_hanzi','independent_writing'])assert.deepEqual(restored.questions[section],[]);
});

test('failed SLM final exam uses server timestamp and enforces the full 24-hour retry cooldown',async()=>{
  const user=await addUser('final-retry-owner');completeRequiredEvidence(user.id);db.prepare('UPDATE sessions SET expires_at=? WHERE user_id=?').run(now+200000,user.id);
  let response=await call('/api/v1/slm/final-exams',{method:'POST',cookie:user.cookie,csrf:user.csrf,body:{level:2,language:'en',idempotency_key:'final-fail-key-001'}});assert.equal(response.status,201);const attempt=(await response.json()).attempt_id,snapshot=JSON.parse(db.prepare('SELECT result_json FROM slm_final_exams WHERE id=?').get(attempt).result_json),questions=snapshot.questions;let revision=1;
  for(const section of ['hanzi_translation','pinyin_hanzi'])for(const q of questions[section]){response=await call('/api/v1/slm/final-exams/answer',{method:'PUT',cookie:user.cookie,csrf:user.csrf,body:{attempt_id:attempt,expected_revision:revision,section,word_id:q.word_id,answer:q.answer}});assert.equal(response.status,200);revision=(await response.json()).revision;}
  for(const [i,q] of questions.independent_writing.entries()){const cells=i<10?[...q.hanzi].map(ch=>WRITING_ASSETS[ch].medians.map(stroke=>stroke.map(([x,y])=>[Math.round(x/1024*1000),Math.round((900-y)/1024*1000)]))):[...q.hanzi].map(()=>[]);response=await call('/api/v1/slm/final-exams/answer',{method:'PUT',cookie:user.cookie,csrf:user.csrf,body:{attempt_id:attempt,expected_revision:revision,section:'independent_writing',word_id:q.word_id,answer:{cells}}});assert.equal(response.status,200);revision=(await response.json()).revision;}
  response=await call('/api/v1/slm/final-exams/submit',{method:'POST',cookie:user.cookie,csrf:user.csrf,body:{attempt_id:attempt}});const result=(await response.json()).result;assert.equal(result.passed,false);assert.equal(result.overall.correct,10);assert.equal(result.overall.required,11);assert.equal(result.sections.independent_writing.correct,10);assert.equal(result.retry_after-result.completed_at,86400);
  response=await call('/api/v1/slm/final-exams',{method:'POST',cookie:user.cookie,csrf:user.csrf,body:{level:2,language:'en',idempotency_key:'final-fail-key-002'}});assert.equal(response.status,429);assert.equal((await response.json()).retry_after,result.retry_after);
  const original=Date.now;try{Date.now=()=>result.retry_after*1000;response=await call('/api/v1/slm/final-exams',{method:'POST',cookie:user.cookie,csrf:user.csrf,body:{level:2,language:'en',idempotency_key:'final-retry-key-003'}});assert.equal(response.status,201);const retry=await response.json();assert.notEqual(retry.attempt_id,attempt);assert.notDeepEqual(JSON.parse(db.prepare('SELECT selected_words_json FROM slm_final_exams WHERE id=?').get(retry.attempt_id).selected_words_json),JSON.parse(db.prepare('SELECT selected_words_json FROM slm_final_exams WHERE id=?').get(attempt).selected_words_json));}finally{Date.now=original;}
});

test('0022 migration rollback removes only exam concurrency and cursor metadata',()=>{
  const local=new D1(),sqlite=local.sqlite;sqlite.prepare("INSERT INTO users(id,email,password_hash,password_salt,created_at,updated_at) VALUES('rollback-owner','rollback@example.invalid','hash','salt',1,1)").run();sqlite.prepare("INSERT INTO slm_final_exams(id,user_id,level,idempotency_key,status,selected_words_json,created_at) VALUES('rollback-exam','rollback-owner',1,'rollback-key','in_progress','[]',1)").run();sqlite.exec(readFileSync(resolve('migrations/rollback/0022_slm_final_exams.sql'),'utf8'));const columns=sqlite.prepare('PRAGMA table_info(slm_final_exams)').all().map(row=>row.name);assert.equal(columns.includes('revision'),false);assert.equal(columns.includes('section'),false);assert.equal(columns.includes('question_position'),false);assert.equal(sqlite.prepare("SELECT status FROM slm_final_exams WHERE id='rollback-exam'").get().status,'in_progress');assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='index' AND name='slm_final_exam_one_active_idx'").get().n,0);sqlite.close();
});
