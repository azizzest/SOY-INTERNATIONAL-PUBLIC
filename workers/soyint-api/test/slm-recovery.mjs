import { seedVerifiedSession } from './helpers/verified-progression.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WRITING_ASSETS } from '../src/writing-assets.generated.js';
import { HANDWRITING_VERSION, writingCharacters } from '../src/slm-handwriting.js';
import { digest, fetch as workerFetch } from '../src/index.js';

const migrationFiles=['0001_initial.sql','0002_admin_auth.sql','0003_admin_management.sql','0004_private_curriculum.sql','0005_admin_private_documents.sql','0006_university_catalog.sql','0007_university_public_filters.sql','0008_university_admissions_costs.sql','0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql','0011_learner_onboarding_placement.sql','0012_course_certificates.sql','0013_official_certification_standard.sql','0014_server_verified_course_evidence.sql','0015_certification_policy_v2.sql','0016_learning_social.sql','0017_slm_learning_persistence.sql','0018_slm_published_vocabulary.sql','0019_slm_assessment_revision.sql','0020_slm_word_level_mastery.sql','0021_slm_recovery_lesson_flow.sql','0022_slm_final_exams.sql','0023_slm_integration_indexes.sql','0061_non_replayable_progress.sql','0058_regular_lesson_counts.sql'];
const origin='https://soyint.test',now=Math.floor(Date.now()/1000);
class Statement{constructor(db,sql,values=[]){this.db=db;this.sql=sql;this.values=values;}bind(...values){this.values=values;return this;}first(){return this.db.sqlite.prepare(this.sql).get(...this.values)||null;}all(){return{results:this.db.sqlite.prepare(this.sql).all(...this.values)};}run(){const result=this.db.sqlite.prepare(this.sql).run(...this.values);return{meta:{changes:Number(result.changes)}};}}
class TestD1{constructor(){this.sqlite=new DatabaseSync(':memory:');this.sqlite.exec('PRAGMA foreign_keys=ON');}prepare(sql){return new Statement(this,sql);}batch(statements){this.sqlite.exec('BEGIN');try{const values=statements.map(item=>item.run());this.sqlite.exec('COMMIT');return values;}catch(error){this.sqlite.exec('ROLLBACK');throw error;}}migrate(){for(const file of migrationFiles)this.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));}}
function env(){return{DB:new TestD1(),WEB_ORIGIN:origin,REGISTRATION_ENABLED:'false',LEGAL_APPROVED:'false',RATE_LIMIT_SECRET:'slm-recovery-test-secret',SLM_NON_REPLAYABLE_PROGRESS_ENABLED:'true',SLM_PRACTICE_ASSESSMENT_ELIGIBILITY:'true'};}
function req(path,{method='GET',body,cookie='',csrf=''}={}){return new Request(`${origin}${path}`,{method,headers:{Origin:origin,'Sec-Fetch-Site':'same-origin',...(body===undefined?{}:{'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});}
const call=(bindings,path,options)=>workerFetch(req(path,options),bindings);
async function user(bindings,id,level='2'){const token='token-'+id,at=now,csrf='csrf-'+id;bindings.DB.sqlite.prepare("INSERT INTO users(id,email,password_hash,password_salt,hsk_level,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(id,`${id}@example.invalid`,'hash','salt',level,at,at,at);bindings.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(token),id,csrf,at+3600,at,at);return{id,cookie:`soyint_session=${token}`,csrf};}
function seedWords(db,count=20){const chars=Object.keys(WRITING_ASSETS).filter(char=>!/[\s\u0000-\u007f]/.test(char)).slice(0,count);assert.equal(chars.length,count);const insertWord=db.prepare('INSERT INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)');
  db.prepare('INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(2,\'hsk-2-lesson-001\',0,\'Regular lesson\',\'Обычный урок\',\'Дарси муқаррарӣ\')').run();
  chars.forEach((hanzi,index)=>{const word_id=`REC-WORD-${String(index).padStart(3,'0')}`,payload={hanzi,pinyin:`ci${index+1}`,meaning_en:[{value:`meaning ${index}`,verification_status:'founder_approved'}],meaning_ru:[{value:`значение ${index}`,verification_status:'founder_approved'}],meaning_tg:[{value:`маъно ${index}`,verification_status:'founder_approved'}]};insertWord.run(word_id,JSON.stringify(payload));db.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal,public_payload_json) VALUES(2,?,?,?)').run(word_id,index,JSON.stringify(payload));db.prepare('INSERT INTO slm_lesson_words(level,lesson_id,word_id,ordinal) VALUES(2,\'hsk-2-lesson-001\',?,?)').run(word_id,index);});
  return chars.map((_,index)=>`REC-WORD-${String(index).padStart(3,'0')}`);
}
function seedPool(db,owner,ids){const statement=db.prepare('INSERT OR IGNORE INTO slm_recovery_pool(user_id,level,word_id,added_at) VALUES(?,2,?,?)');ids.forEach((id,index)=>statement.run(owner, id,now+index));}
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

test('recovery pool offers 10-word assignments at threshold, deduplicates, isolates users, and serializes concurrent creation',async()=>{
  const bindings=env();bindings.DB.migrate();const db=bindings.DB.sqlite,ids=seedWords(db),owner=await user(bindings,'recovery-pool-owner'),other=await user(bindings,'recovery-pool-other');
  for(const size of [0,1,9,10,11,20]){
    const id=`pool-size-${size}`;await user(bindings,id);seedPool(db,id,ids.slice(0,size));if(size)seedPool(db,id,[ids[0]]);
    const response=await call(bindings,`/api/v1/slm/recovery?level=2`,{cookie:`soyint_session=token-${id}`}),state=await response.json();assert.equal(response.status,200);assert.equal(state.eligible_count,size);assert.equal(state.can_generate,size>=10);
    if(size>=10){
      const starts=await Promise.all([1,2].map(()=>call(bindings,'/api/v1/slm/recovery/assignments',{method:'POST',cookie:`soyint_session=token-${id}`,csrf:`csrf-${id}`,body:{level:2}})));
      assert.equal(starts.filter(row=>row.status===201).length,1);assert.equal(starts.filter(row=>row.status===200).length,1);
      const assignments=await Promise.all(starts.map(row=>row.json())),lessonId=assignments[0].lesson_id;assert.ok(assignments.every(row=>row.lesson_id===lessonId));assert.equal(db.prepare('SELECT COUNT(*) AS n FROM slm_recovery_lesson_words WHERE recovery_lesson_id=?').get(lessonId).n,10);
      const available=await call(bindings,`/api/v1/slm/recovery/assignments/${lessonId}?level=2`,{cookie:`soyint_session=token-${id}`});assert.equal((await available.json()).records.length,10);
      const remaining=Number(db.prepare('SELECT COUNT(*) AS n FROM slm_recovery_pool WHERE user_id=?').get(id).n);assert.equal(remaining,size);
    }
  }
  let isolated=await call(bindings,'/api/v1/slm/recovery?level=2',{cookie:other.cookie});assert.equal((await isolated.json()).eligible_count,0);
  const some=db.prepare("SELECT id FROM slm_recovery_lessons WHERE user_id='pool-size-10'").get().id;
  isolated=await call(bindings,`/api/v1/slm/recovery/assignments/${some}?level=2`,{cookie:other.cookie});assert.equal(isolated.status,404);
  const hsk4=await user(bindings,'recovery-hsk4-owner','4');ids.slice(0,2).forEach((word_id,index)=>{db.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal,public_payload_json) VALUES(4,?,?,?)').run(word_id,index,db.prepare('SELECT payload_json FROM slm_vocabulary WHERE word_id=?').get(word_id).payload_json);});db.prepare('INSERT INTO slm_recovery_pool(user_id,level,word_id,added_at) VALUES(?,4,?,?)').run(hsk4.id,ids[0],now);
  const levelSeparated=await call(bindings,'/api/v1/slm/recovery?level=4',{cookie:hsk4.cookie});assert.equal((await levelSeparated.json()).eligible_count,1);
  assert.equal((await call(bindings,'/api/v1/slm/recovery?level=2')).status,401);
  assert.equal((await call(bindings,'/api/v1/slm/recovery/assignments',{method:'POST',cookie:hsk4.cookie,body:{level:4}})).status,403);
  assert.equal((await call(bindings,'/api/v1/slm/recovery?level=5',{cookie:owner.cookie})).status,404);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);db.close();
});

test('recovery lessons allow 1–9 word partial assignments only after every regular lesson is complete',async()=>{
  const bindings=env();bindings.DB.migrate();const db=bindings.DB.sqlite,ids=seedWords(db),owner=await user(bindings,'recovery-partial-owner');
  for(const size of [1,9]){
    const id=`partial-size-${size}`;await user(bindings,id);seedPool(db,id,ids.slice(0,size));
    let state=await (await call(bindings,'/api/v1/slm/recovery?level=2',{cookie:`soyint_session=token-${id}`})).json();assert.equal(state.can_generate,false);
    db.prepare("INSERT INTO slm_learning_sessions(id,user_id,client_key,level,lesson_id,answers_json,status,created_at,updated_at) VALUES(?,?,?,2,'hsk-2-lesson-001','[{\"phase\":\"complete\"}]','completed',?,?)").run(`regular-${size}`,id,`regular-key-${size}`,now,now);
    state=await (await call(bindings,'/api/v1/slm/recovery?level=2',{cookie:`soyint_session=token-${id}`})).json();assert.equal(state.regular_lessons_complete,true);assert.equal(state.can_generate,true);
    const created=await call(bindings,'/api/v1/slm/recovery/assignments',{method:'POST',cookie:`soyint_session=token-${id}`,csrf:`csrf-${id}`,body:{level:2}});assert.equal(created.status,201);const lessonId=(await created.json()).lesson_id;
    const records=await call(bindings,`/api/v1/slm/recovery/assignments/${lessonId}?level=2`,{cookie:`soyint_session=token-${id}`});assert.equal((await records.json()).records.length,size);
  }
  const active=await call(bindings,'/api/v1/slm/recovery/assignments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2}});assert.equal(active.status,409);
  db.close();
});

test('recovery learning autosaves across devices and delayed retry lifecycle retains mastery and pool history',async()=>{
  const bindings=env();bindings.DB.migrate();const db=bindings.DB.sqlite,ids=seedWords(db,10),owner=await user(bindings,'recovery-lifecycle-owner'),other=await user(bindings,'recovery-lifecycle-other');seedPool(db,owner.id,ids);
  const assignmentResponse=await call(bindings,'/api/v1/slm/recovery/assignments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2}}),assignment=await assignmentResponse.json(),lessonId=assignment.lesson_id;assert.equal(assignmentResponse.status,201);
  const detail=await call(bindings,`/api/v1/slm/recovery/assignments/${lessonId}?level=2`,{cookie:owner.cookie}),records=(await detail.json()).records,words=records.map(row=>row.word_id);
  let response=await call(bindings,'/api/v1/slm/sessions',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{client_key:'recovery-session-device',level:2,lesson_id:lessonId,current_word_id:words[0],question_position:0,answers:[],expected_revision:0}});assert.equal(response.status,200);let saved=await response.json(),revision=saved.revision,sessionId=saved.id;
  const deviceToken='second-device-recovery';db.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(deviceToken),owner.id,'second-device-recovery-csrf',now+3600,now,now);const second={cookie:`soyint_session=${deviceToken}`};
  response=await call(bindings,'/api/v1/slm/sessions?client_key=recovery-session-device',{cookie:second.cookie});assert.equal((await response.json()).sessions[0].current_word_id,words[0]);
  const writeInsert=db.prepare('INSERT INTO slm_writing_attempts(id,user_id,level,word_id,session_id,mode,idempotency_key,input_json,result_json,created_at) VALUES(?,?,2,?,?,?,? ,\'{\"cells\":[],\"skip\":false}\',?,?)');
  for(const word_id of words){for(let attempt=0;attempt<3;attempt++)writeInsert.run(crypto.randomUUID(),owner.id,word_id,sessionId,'guided',`guide-${word_id}-${attempt}`,JSON.stringify({version:HANDWRITING_VERSION,outcome:'passed'}),now+attempt);writeInsert.run(crypto.randomUUID(),owner.id,word_id,sessionId,'independent',`independent-${word_id}`,JSON.stringify({version:HANDWRITING_VERSION,outcome:'passed'}),now+4);}
  seedVerifiedSession(db,sessionId);
  for(let index=0;index<words.length;index++){
    const final=index===words.length-1,body={client_key:'recovery-session-device',level:2,lesson_id:lessonId,current_word_id:words[index],question_position:index,answers:final?[{word_id:words[index],phase:'complete'}]:[{word_id:words[index],phase:'independent'}],expected_revision:revision};
    response=await call(bindings,'/api/v1/slm/sessions',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body});assert.equal(response.status,200);revision=(await response.json()).revision;
  }
  assert.equal(db.prepare('SELECT status FROM slm_recovery_lessons WHERE id=?').get(lessonId).status,'completed');
  const otherSessions=await call(bindings,'/api/v1/slm/sessions?client_key=recovery-session-device',{cookie:other.cookie});assert.equal((await otherSessions.json()).sessions.length,0);
  const startAssessment=async(kind,key)=>call(bindings,'/api/v1/slm/assessments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,lesson_id:lessonId,kind,idempotency_key:key,language:'tg'}});
  const answerAttempt=async(attempt,correctWritingCount)=>{
    const row=db.prepare('SELECT result_json FROM slm_assessment_attempts WHERE id=?').get(attempt.attempt_id),data=JSON.parse(row.result_json),questions=data.questions;let rev=attempt.revision;
    for(const section of ['hanzi_translation','pinyin_hanzi'])for(const q of questions[section]){const result=await call(bindings,'/api/v1/slm/assessment',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:attempt.attempt_id,expected_revision:rev,section,word_id:q.word_id,answer:q.answer}});assert.equal(result.status,200);rev=(await result.json()).revision;}
    for(const [index,q] of questions.independent_writing.entries()){
      let answer={skip:true};if(index<correctWritingCount)answer={cells:writingCharacters(q.hanzi).map(char=>WRITING_ASSETS[char].medians.map(stroke=>{const step=Math.max(1,Math.ceil(stroke.length/20));return stroke.filter((_,i)=>i%step===0).slice(0,40).map(([x,y])=>[Math.round(x/1024*1000),Math.round((900-y)/1024*1000)]);} ))};
      const result=await call(bindings,'/api/v1/slm/assessment',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:attempt.attempt_id,expected_revision:rev,section:'independent_writing',word_id:q.word_id,answer}});assert.equal(result.status,200);rev=(await result.json()).revision;
    }
    return call(bindings,'/api/v1/slm/assessment/submit',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:attempt.attempt_id}});
  };
  response=await startAssessment('initial','recovery-initial-001');assert.equal(response.status,201);let initial=await response.json();assert.equal(initial.questions.independent_writing.length,10);const crossDeviceAssessment=await call(bindings,`/api/v1/slm/assessment?attempt_id=${initial.attempt_id}`,{cookie:second.cookie});assert.equal(crossDeviceAssessment.status,200);let initialResult=await answerAttempt(initial,6);assert.equal((await initialResult.json()).passed,true);
  const schedule=db.prepare('SELECT eligible_at,first_passed_at FROM slm_verified_retention_schedules WHERE user_id=? AND lesson_id=?').get(owner.id,lessonId);assert.equal(schedule.eligible_at-schedule.first_passed_at,604800);
  const otherAttempt=await call(bindings,`/api/v1/slm/assessment?attempt_id=${initial.attempt_id}`,{cookie:other.cookie});assert.equal(otherAttempt.status,404);
  const originalNow=Date.now;db.prepare('UPDATE sessions SET expires_at=? WHERE user_id=?').run(schedule.eligible_at+86400,owner.id);try{
    Date.now=()=>schedule.eligible_at*1000;
    response=await startAssessment('delayed','recovery-delayed-fail');assert.equal(response.status,201);let delayed=await response.json();assertNoScoringMaterialInQuestions(delayed.questions);const delayedResume=await call(bindings,`/api/v1/slm/assessment?attempt_id=${delayed.attempt_id}`,{cookie:owner.cookie});assert.equal(delayedResume.status,200);const delayedRestored=await delayedResume.json();assert.deepEqual(delayedRestored.questions,delayed.questions);assertNoScoringMaterialInQuestions(delayedRestored.questions);let result=await answerAttempt(delayed,8);assert.equal(result.status,200);result=await result.json();assert.equal(result.passed,false);assert.equal(result.score.required,9);assert.equal(db.prepare('SELECT eligible_at FROM slm_verified_retention_schedules WHERE user_id=? AND lesson_id=?').get(owner.id,lessonId).eligible_at,schedule.eligible_at);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM slm_recovery_pool WHERE user_id=?').get(owner.id).n,2);assert.equal(db.prepare("SELECT COUNT(*) AS n FROM slm_vocabulary_progress WHERE user_id=? AND state='MASTERED'").get(owner.id).n,8);
    response=await startAssessment('delayed','recovery-delayed-retry-2');assert.equal(response.status,201);delayed=await response.json();result=await answerAttempt(delayed,8);assert.equal(result.status,200);result=await result.json();assert.equal(result.passed,false);assert.equal(db.prepare('SELECT eligible_at FROM slm_verified_retention_schedules WHERE user_id=? AND lesson_id=?').get(owner.id,lessonId).eligible_at,schedule.eligible_at);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM slm_recovery_pool WHERE user_id=?').get(owner.id).n,2);
    response=await startAssessment('delayed','recovery-delayed-retry-3');assert.equal(response.status,201);delayed=await response.json();result=await answerAttempt(delayed,9);assert.equal(result.status,200);result=await result.json();assert.equal(result.passed,true);assert.equal(result.score.required,9);assert.equal(db.prepare("SELECT status FROM slm_verified_retention_schedules WHERE user_id=? AND lesson_id=?").get(owner.id,lessonId).status,'completed');assert.equal(db.prepare('SELECT COUNT(*) AS n FROM slm_recovery_pool WHERE user_id=?').get(owner.id).n,1);assert.equal(db.prepare("SELECT COUNT(*) AS n FROM slm_vocabulary_progress WHERE user_id=? AND state='MASTERED'").get(owner.id).n,9);assert.equal(db.prepare("SELECT COUNT(*) AS n FROM slm_assessment_attempts WHERE user_id=? AND lesson_id=? AND kind='delayed'").get(owner.id,lessonId).n,3);
  }finally{Date.now=originalNow;}
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM slm_recovery_lesson_words WHERE recovery_lesson_id=?').get(lessonId).n,10);
  db.prepare("INSERT INTO slm_learning_sessions(id,user_id,client_key,level,lesson_id,answers_json,status,created_at,updated_at) VALUES('regular-complete-lifecycle',?,'regular-complete-lifecycle-key',2,'hsk-2-lesson-001','[{\"phase\":\"complete\"}]','completed',?,?)").run(owner.id,now,now);
  const remaining=await call(bindings,'/api/v1/slm/recovery?level=2',{cookie:owner.cookie}),remainingState=await remaining.json();assert.equal(remainingState.eligible_count,1);assert.equal(remainingState.regular_lessons_complete,true);assert.equal(remainingState.can_generate,true);
  const nextRecovery=await call(bindings,'/api/v1/slm/recovery/assignments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2}});assert.equal(nextRecovery.status,201);assert.equal((await nextRecovery.json()).word_count,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM slm_recovery_pool WHERE user_id=?').get(owner.id).n,1);db.close();
});

test('regular completion counts distinct owner lessons with a complete phase', async () => {
  const bindings=env();bindings.DB.migrate();const db=bindings.DB.sqlite;
  seedWords(db,10);
  db.prepare("INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(2,'hsk-2-lesson-002',1,'Second','Второй','Дуюм')").run();
  const owner=await user(bindings,'distinct-owner');
  const other=await user(bindings,'distinct-other');
  const insert=db.prepare("INSERT INTO slm_learning_sessions(id,user_id,client_key,level,lesson_id,answers_json,status,created_at,updated_at) VALUES(?,?,?,2,?,?,'completed',?,?)");
  const add=(id,who,lesson,answers)=>insert.run(id,who,id,lesson,JSON.stringify(answers),now,now);
  add('one',owner.id,'hsk-2-lesson-001',[{phase:'complete'}]);
  add('duplicate',owner.id,'hsk-2-lesson-001',[{phase:'complete'}]);
  add('incomplete',owner.id,'hsk-2-lesson-002',[]);
  add('other',other.id,'hsk-2-lesson-002',[{phase:'complete'}]);
  const status=async()=>await (await call(bindings,'/api/v1/slm/recovery?level=2',{cookie:owner.cookie})).json();
  assert.equal((await status()).regular_lessons_complete,false);
  for(let i=0;i<64;i++)add(`repeat-${i}`,owner.id,'hsk-2-lesson-001',[{phase:'complete'}]);
  assert.equal((await status()).regular_lessons_complete,false);
  add('second',owner.id,'hsk-2-lesson-002',[{phase:'complete'}]);
  assert.equal((await status()).regular_lessons_complete,true);
  db.close();
});

test('regular lesson denominator follows inserts, moves and deletes', () => {
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE slm_lessons(level INTEGER,lesson_id TEXT,is_recovery INTEGER,PRIMARY KEY(level,lesson_id)); INSERT INTO slm_lessons VALUES(1,'a',0),(1,'b',1);");
  db.exec(readFileSync(resolve('migrations','0058_regular_lesson_counts.sql'),'utf8'));
  const count=level=>db.prepare('SELECT lesson_count FROM slm_regular_lesson_counts WHERE level=?').get(level)?.lesson_count||0;
  assert.equal(count(1),1);
  db.exec("INSERT INTO slm_lessons VALUES(1,'c',0); UPDATE slm_lessons SET level=2 WHERE lesson_id='c';");
  assert.equal(count(1),1);assert.equal(count(2),1);
  db.exec("UPDATE slm_lessons SET is_recovery=0 WHERE lesson_id='b'; DELETE FROM slm_lessons WHERE lesson_id='a';");
  assert.equal(count(1),1);assert.equal(count(2),1);
  db.exec("UPDATE slm_lessons SET is_recovery=1 WHERE lesson_id='c'; DELETE FROM slm_lessons WHERE lesson_id='b';");
  assert.equal(count(1),0);assert.equal(count(2),0);
  db.close();
});
