import { seedVerifiedSession } from './helpers/verified-progression.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { WRITING_ASSETS } from '../src/writing-assets.generated.js';
import { writingCharacters } from '../src/slm-handwriting.js';
import { execFileSync } from 'node:child_process';
import { digest, fetch as workerFetch } from '../src/index.js';
import { persistDelayedResults, persistInitialPass } from '../src/slm.js';

const migrationFiles = ['0001_initial.sql','0002_admin_auth.sql','0003_admin_management.sql','0004_private_curriculum.sql','0005_admin_private_documents.sql','0006_university_catalog.sql','0007_university_public_filters.sql','0008_university_admissions_costs.sql','0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql','0011_learner_onboarding_placement.sql','0012_course_certificates.sql','0013_official_certification_standard.sql','0014_server_verified_course_evidence.sql','0015_certification_policy_v2.sql','0016_learning_social.sql','0017_slm_learning_persistence.sql','0018_slm_published_vocabulary.sql','0019_slm_assessment_revision.sql','0020_slm_word_level_mastery.sql','0021_slm_recovery_lesson_flow.sql','0022_slm_final_exams.sql','0023_slm_integration_indexes.sql','0061_non_replayable_progress.sql','0058_regular_lesson_counts.sql'];
const origin = 'https://soyint.test', now = Math.floor(Date.now()/1000);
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
class Statement { constructor(db,sql,values=[]){this.db=db;this.sql=sql;this.values=values;} bind(...values){this.values=values;return this;} first(){return this.db.sqlite.prepare(this.sql).get(...this.values)||null;} all(){return{results:this.db.sqlite.prepare(this.sql).all(...this.values)};} run(){const result=this.db.sqlite.prepare(this.sql).run(...this.values);return{meta:{changes:Number(result.changes)}};} }
class TestD1 { constructor(){this.sqlite=new DatabaseSync(':memory:');this.sqlite.exec('PRAGMA foreign_keys=ON');} prepare(sql){return new Statement(this,sql);} batch(statements){this.sqlite.exec('BEGIN');try{const values=statements.map(item=>item.run());this.sqlite.exec('COMMIT');return values;}catch(error){this.sqlite.exec('ROLLBACK');throw error;}} migrate(){for(const file of migrationFiles)this.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));} }
function env(){return{DB:new TestD1(),WEB_ORIGIN:origin,ADMIN_ORIGIN:'https://admin.soyint.test',REGISTRATION_ENABLED:'false',LEGAL_APPROVED:'false',RATE_LIMIT_SECRET:'slm-isolated-test-secret',SLM_PRACTICE_ASSESSMENT_ELIGIBILITY:'true',SLM_NON_REPLAYABLE_PROGRESS_ENABLED:'true'};}
function req(path,{method='GET',body,cookie='',csrf=''}={}){return new Request(`${origin}${path}`,{method,headers:{Origin:origin,'Sec-Fetch-Site':'same-origin',...(body===undefined?{}:{'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function addUser(bindings,id,level='2') { const token=`token-${id}`,at=now;bindings.DB.sqlite.prepare("INSERT INTO users(id,email,password_hash,password_salt,hsk_level,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(id,`${id}@example.invalid`,'old-hash','salt',level,at,at,at);bindings.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(token),id,`csrf-${id}`,at+3600,at,at);return{id,token,cookie:`soyint_session=${token}`,csrf:`csrf-${id}`}; }
function seedLesson(db,level=2,lessonId='lesson-1'){const sqlite=db.sqlite||db;sqlite.prepare('INSERT INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)').run('WORD-A','{}');sqlite.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal) VALUES(?,?,?)').run(level,'WORD-A',0);sqlite.prepare('INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(?,?,?,?,?,?)').run(level,lessonId,0,'Lesson','Урок','Дарс');sqlite.prepare('INSERT INTO slm_lesson_words(level,lesson_id,word_id,ordinal) VALUES(?,?,?,?)').run(level,lessonId,'WORD-A',0);}
const call=async(bindings,path,options)=>{
  if(path==='/api/v1/slm/writing-practice'&&options?.method==='POST'&&options.body?.mode==='guided'&&!options.body.challenge_id){
    const challenge=await workerFetch(req(path,{...options,body:{...options.body,action:'challenge'}}),bindings);
    if(!challenge.ok)return challenge;
    options={...options,body:{...options.body,challenge_id:(await challenge.json()).challenge_id}};
  }
  return workerFetch(req(path,options),bindings);
};

test('verified lesson assessments start, save, score and persist at HSK 1–4 without audio gates',async()=>{
  const bindings=env();delete bindings.SLM_PRACTICE_ASSESSMENT_ELIGIBILITY;delete bindings.SLM_NON_REPLAYABLE_PROGRESS_ENABLED;
  bindings.SLM_VERIFIED_LESSON_ASSESSMENTS_ENABLED='true';bindings.DB.migrate();
  const db=bindings.DB.sqlite,owner=await addUser(bindings,'verified-lesson-levels','4');
  const samples=['你','好','我','他','她','们','是','有','在','不'];
  for(let level=1;level<=4;level++){
    const lesson=`hsk-${level}-lesson-001`,session=`verified-session-${level}`;
    db.prepare('INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(?,?,0,?,?,?)').run(level,lesson,'Lesson','Урок','Дарс');
    db.prepare("INSERT INTO slm_learning_sessions(id,user_id,client_key,level,lesson_id,answers_json,status,created_at,updated_at) VALUES(?,?,?,?,?,'[{\"phase\":\"complete\"}]','completed',?,?)").run(session,owner.id,session,level,lesson,now,now);
    for(let i=0;i<10;i++){
      const word=`VERIFIED-${level}-${i}`,payload=JSON.stringify({hanzi:samples[i],pinyin:`word${i}`,meaning_en:[`meaning ${i}`]});
      db.prepare('INSERT INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)').run(word,payload);
      db.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal,public_payload_json) VALUES(?,?,?,?)').run(level,word,i,payload);
      db.prepare('INSERT INTO slm_lesson_words(level,lesson_id,word_id,ordinal) VALUES(?,?,?,?)').run(level,lesson,word,i);
      for(let j=0;j<3;j++)db.prepare("INSERT INTO slm_writing_attempts(id,user_id,level,word_id,session_id,mode,idempotency_key,input_json,result_json,created_at) VALUES(?,?,?,?,?,'guided',?,'{}',?,?)")
        .run(`r-${level}-${i}-${j}`,owner.id,level,word,session,`rkey-${level}-${i}-${j}`,JSON.stringify({outcome:'passed',version:'slm-median-1'}),now);
    }
    seedVerifiedSession(db,session);
    const auth={cookie:owner.cookie,csrf:owner.csrf};
    let response=await call(bindings,'/api/v1/slm/assessments',{...auth,method:'POST',body:{level,lesson_id:lesson,kind:'initial',idempotency_key:`verified-start-${level}`}});
    assert.equal(response.status,201);const attempt=await response.json();
    response=await call(bindings,'/api/v1/slm/assessment',{...auth,method:'PUT',body:{attempt_id:attempt.attempt_id,expected_revision:attempt.revision,section:'hanzi_translation',word_id:attempt.questions.hanzi_translation[0].word_id,answer:0}});
    assert.equal(response.status,200);
    response=await call(bindings,'/api/v1/slm/assessment/submit',{...auth,method:'POST',body:{attempt_id:attempt.attempt_id}});
    assert.equal(response.status,200);assert.equal(typeof (await response.json()).passed,'boolean');
    assert.equal(db.prepare('SELECT status FROM slm_assessment_attempts WHERE id=?').get(attempt.attempt_id).status,'submitted');
  }
  db.close();
});

test('client-completed session and replayable practice cannot start a new initial assessment by default',async()=>{
  const bindings=env();delete bindings.SLM_PRACTICE_ASSESSMENT_ELIGIBILITY;delete bindings.SLM_NON_REPLAYABLE_PROGRESS_ENABLED;bindings.DB.migrate();seedLesson(bindings.DB.sqlite,2,'hsk-2-lesson-001');
  const owner=await addUser(bindings,'assessment-practice-gated');
  bindings.DB.sqlite.prepare("INSERT INTO slm_learning_sessions(id,user_id,client_key,level,lesson_id,answers_json,status,created_at,updated_at) VALUES('forged-completion',?,'forged-session-key',2,'hsk-2-lesson-001','[{\"phase\":\"complete\"}]','completed',?,?)").run(owner.id,now,now);
  const response=await call(bindings,'/api/v1/slm/assessments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,lesson_id:'hsk-2-lesson-001',kind:'initial',idempotency_key:'practice-gate-start-01'}});
  assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'assessment_unavailable'});
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) n FROM slm_assessment_attempts WHERE user_id=?').get(owner.id).n,0);
  bindings.DB.sqlite.close();
});

test('delayed assessment start, answer, and submission remain closed until progression gates are enabled',async()=>{
  const bindings=env();delete bindings.SLM_PRACTICE_ASSESSMENT_ELIGIBILITY;delete bindings.SLM_NON_REPLAYABLE_PROGRESS_ENABLED;bindings.DB.migrate();const db=bindings.DB.sqlite,owner=await addUser(bindings,'delayed-assessment-gated');
  db.prepare("INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(2,'hsk-2-lesson-001',0,'Lesson','Урок','Дарс')").run();
  db.prepare("INSERT INTO slm_assessment_attempts(id,user_id,level,lesson_id,kind,status,idempotency_key,result_json,passed,created_at,submitted_at,section,question_position,revision) VALUES('delayed-gate-initial',?,2,'hsk-2-lesson-001','initial','submitted','delayed-gate-initial','{}',1,?,?, 'hanzi_translation',0,1)").run(owner.id,now-604801,now-604801);
  db.prepare("INSERT INTO slm_assessment_attempts(id,user_id,level,lesson_id,kind,status,idempotency_key,result_json,created_at,section,question_position,revision) VALUES('delayed-gate-attempt',?,2,'hsk-2-lesson-001','delayed','in_progress','delayed-gate-attempt','{}',?,'hanzi_translation',0,1)").run(owner.id,now-1);
  db.prepare("INSERT INTO slm_retention_schedules(user_id,level,lesson_id,initial_attempt_id,first_passed_at,eligible_at,status,delayed_attempt_id) VALUES(?,2,'hsk-2-lesson-001','delayed-gate-initial',?,?, 'in_progress','delayed-gate-attempt')").run(owner.id,now-604801,now-1);
  const start=await call(bindings,'/api/v1/slm/assessments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,lesson_id:'hsk-2-lesson-001',kind:'delayed',idempotency_key:'delayed-gate-new-01'}});assert.equal(start.status,503);
  const resume=await call(bindings,'/api/v1/slm/assessments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,lesson_id:'hsk-2-lesson-001',kind:'delayed',idempotency_key:'delayed-gate-attempt'}});assert.equal(resume.status,503);
  const read=await call(bindings,`/api/v1/slm/assessment?attempt_id=delayed-gate-attempt`,{cookie:owner.cookie});assert.equal(read.status,503);
  const answer=await call(bindings,'/api/v1/slm/assessment',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:'delayed-gate-attempt',expected_revision:1,section:'hanzi_translation',word_id:'synthetic-word',answer:0}});assert.equal(answer.status,503);
  const submit=await call(bindings,'/api/v1/slm/assessment/submit',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:'delayed-gate-attempt'}});assert.equal(submit.status,503);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM slm_assessment_attempts WHERE user_id=?').get(owner.id).n,2);assert.equal(db.prepare('SELECT status,delayed_attempt_id FROM slm_retention_schedules WHERE user_id=?').get(owner.id).status,'in_progress');assert.equal(db.prepare('SELECT COUNT(*) n FROM slm_vocabulary_progress WHERE user_id=?').get(owner.id).n,0);db.close();
});

test('three passed guided receipts advance lessons while failed/skipped practice and closed assessment gates do not',async()=>{
  const bindings=env();delete bindings.SLM_NON_REPLAYABLE_PROGRESS_ENABLED;delete bindings.SLM_PRACTICE_ASSESSMENT_ELIGIBILITY;bindings.DB.migrate();
  const seed=execFileSync('python3',['tools/build_slm_curriculum_seed.py'],{cwd:resolve('../..'),encoding:'utf8',maxBuffer:32*1024*1024});bindings.DB.sqlite.exec(seed);
  const db=bindings.DB.sqlite,owner=await addUser(bindings,'guided-progress-gated','4'),lesson='hsk-1-v2-lesson-001',auth={cookie:owner.cookie,csrf:owner.csrf};
  const recordsResponse=await call(bindings,`/api/v1/slm/lesson-words?level=1&lesson_id=${lesson}`,{cookie:owner.cookie});assert.equal(recordsResponse.status,200);const {records}=await recordsResponse.json();assert.ok(records.length>=2);
  const save=(word,ordinal,revision,answers=[])=>call(bindings,'/api/v1/slm/sessions',{...auth,method:'PUT',body:{client_key:'guided-progress-device',level:1,lesson_id:lesson,current_word_id:word.word_id,question_position:ordinal,answers,expected_revision:revision}});
  const started=await save(records[0],0,0);assert.equal(started.status,200);const session=await started.json();
  const write=(word,mode,cells,extra={},key)=>call(bindings,'/api/v1/slm/writing-practice',{...auth,method:'POST',body:{session_id:session.id,level:1,word_id:word.word_id,mode,cells,idempotency_key:key,...extra}});
  const empty=await write(records[0],'guided',writingCharacters(records[0].hanzi).map(()=>[]),{},'guided-empty-key-01');assert.equal(empty.status,201);assert.equal((await empty.json()).receipt.guided,0);
  const forged=await save(records[1],1,1);assert.equal(forged.status,422);assert.equal((await forged.json()).error,'writing_practice_required');
  const skipped=await write(records[0],'independent',[],{skip:true},'guided-skip-key-01');assert.equal(skipped.status,409);
  const drawing=(word,delta)=>writingCharacters(word.hanzi).map(char=>WRITING_ASSETS[char].medians.map(stroke=>stroke.map(([x,y])=>[x/1024,(900-y)/1024].map(n=>Math.min(1000,Math.max(0,Math.round(n*1000+delta)))))));
  for(const [index,delta] of [0,10,-10].entries()){
    const passed=await write(records[0],'guided',drawing(records[0],delta),{},`guided-pass-key-${index}-01`);assert.equal(passed.status,201);const value=await passed.json();assert.equal(value.grade.outcome,'passed');assert.equal(value.receipt.guided,index+1);
    if(index<2){const blocked=await save(records[1],1,1);assert.equal(blocked.status,422);assert.equal((await blocked.json()).error,'writing_practice_required');}
  }
  const advanced=await save(records[1],1,1);assert.equal(advanced.status,200);assert.equal((await advanced.json()).revision,2);
  const prematureComplete=await save(records[1],1,2,[{word_id:records[1].word_id,phase:'complete'}]);assert.equal(prematureComplete.status,422);
  const assessment=await call(bindings,'/api/v1/slm/assessments',{...auth,method:'POST',body:{level:1,lesson_id:lesson,kind:'initial',idempotency_key:'guided-assess-gate-01'}});assert.equal(assessment.status,503);assert.deepEqual(await assessment.json(),{error:'assessment_unavailable'});
  const final=await call(bindings,'/api/v1/slm/final-exams',{...auth,method:'POST',body:{level:1,language:'en',idempotency_key:'guided-final-gate-01'}});assert.equal(final.status,503);assert.deepEqual(await final.json(),{error:'exam_unavailable'});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM slm_assessment_attempts WHERE user_id=?').get(owner.id).n,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM slm_final_exams WHERE user_id=?').get(owner.id).n,0);db.close();
});

test('SLM assessment route cancels an oversized unknown-length streamed request',async()=>{
  const bindings=env();bindings.DB.migrate();const owner=await addUser(bindings,'oversized-slm-assessment');let canceled=false;
  const request=new Request(`${origin}/api/v1/slm/assessments`,{method:'POST',headers:{Origin:origin,'Sec-Fetch-Site':'same-origin','Content-Type':'application/json','Cookie':owner.cookie,'X-CSRF-Token':owner.csrf},body:new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(240001));},cancel(){canceled=true;}},{highWaterMark:0}),duplex:'half'});
  const response=await workerFetch(request,bindings);assert.equal(response.status,422);assert.equal(canceled,true);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) n FROM slm_assessment_attempts').get().n,0);bindings.DB.sqlite.close();
});

test('0017 applies after all existing migrations and preserves accounts plus legacy progress',()=>{
  const db=new TestD1();for(const file of migrationFiles.slice(0,16))db.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));
  db.sqlite.prepare("INSERT INTO users(id,email,password_hash,password_salt,created_at,updated_at) VALUES('historic','historic@example.invalid','legacy-hash','legacy-salt',?,?)").run(now,now);
  db.sqlite.prepare("INSERT INTO progress(user_id,item_id,mode,payload_json,revision,updated_at) VALUES('historic','old-word','flashcard','{\"seen\":true}',7,?)").run(now);
    db.sqlite.exec(readFileSync(resolve('migrations','0017_slm_learning_persistence.sql'),'utf8'));
  db.sqlite.prepare('INSERT INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)').run('WORD-002776','{}');
  db.sqlite.prepare('INSERT INTO slm_vocabulary_aliases(source_word_id,canonical_word_id,source_level) VALUES(?,?,?)').run('WORD-002777','WORD-002776',5);
  assert.equal(db.sqlite.prepare('SELECT canonical_word_id FROM slm_vocabulary_aliases WHERE source_word_id=?').get('WORD-002777').canonical_word_id,'WORD-002776');
  const preservedUser=db.sqlite.prepare("SELECT id,password_hash FROM users WHERE id='historic'").get();assert.equal(preservedUser.id,'historic');assert.equal(preservedUser.password_hash,'legacy-hash');
  assert.equal(db.sqlite.prepare("SELECT revision,payload_json FROM progress WHERE user_id='historic'").get().revision,7);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM slm_vocabulary_progress').get().n,0);
  db.sqlite.close();
});

test('all SLM migrations preserve legacy data, recover from an interrupted index migration, and restore an isolated backup',()=>{
  const dir=mkdtempSync(join(tmpdir(),'slm-migration-recovery-'));
  const snapshot=join(dir,'before-slm.sqlite');
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys=ON');
    for(const file of migrationFiles.slice(0,16)) db.exec(readFileSync(resolve('migrations',file),'utf8'));
    db.prepare("INSERT INTO users(id,email,password_hash,password_salt,created_at,updated_at) VALUES('previous-production','previous@example.invalid','preserved-hash','preserved-salt',1,1)").run();
    db.prepare("INSERT INTO progress(user_id,item_id,mode,payload_json,revision,updated_at) VALUES('previous-production','legacy-progress','flashcard','{\"seen\":true}',4,1)").run();
    db.exec(`VACUUM INTO '${snapshot}'`);
    for(const file of migrationFiles.slice(16,22)) db.exec(readFileSync(resolve('migrations',file),'utf8'));
    // Applying the additive index migration inside a transaction makes a failed
    // deployment attempt recoverable without leaving a partially indexed schema.
    assert.throws(()=>db.exec(`BEGIN IMMEDIATE;
      CREATE INDEX slm_sessions_lesson_completion_idx ON slm_learning_sessions(user_id,level,lesson_id,status);
      SELECT missing_column FROM deliberately_missing_table;
      COMMIT;`),/no such table/);
    db.exec('ROLLBACK');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='index' AND name='slm_sessions_lesson_completion_idx'").get().n,0);
    db.exec(readFileSync(resolve('migrations','0023_slm_integration_indexes.sql'),'utf8'));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='index' AND name IN ('slm_sessions_lesson_completion_idx','slm_assessment_lesson_pass_idx','slm_final_exam_history_idx','slm_certificate_profile_idx')").get().n,4);
    const migratedUser=db.prepare("SELECT id,password_hash FROM users WHERE id='previous-production'").get();
    assert.equal(migratedUser.id,'previous-production');assert.equal(migratedUser.password_hash,'preserved-hash');
    const migratedProgress=db.prepare("SELECT revision,payload_json FROM progress WHERE user_id='previous-production'").get();
    assert.equal(migratedProgress.revision,4);assert.equal(migratedProgress.payload_json,'{"seen":true}');
    const restored=new DatabaseSync(snapshot);
    try {
      const restoredUser=restored.prepare("SELECT id,password_hash FROM users WHERE id='previous-production'").get();
      assert.equal(restoredUser.id,'previous-production');assert.equal(restoredUser.password_hash,'preserved-hash');
      assert.equal(restored.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='slm_learning_sessions'").get().n,0);
    } finally { restored.close(); }
  } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('owner-scoped autosave restores sessions across devices and rejects duplicates and stale writes',async()=>{
  const bindings=env();bindings.DB.migrate();seedLesson(bindings.DB.sqlite);const owner=await addUser(bindings,'slm-owner'),other=await addUser(bindings,'slm-other');
  const deviceToken='second-device-owner';bindings.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(deviceToken),owner.id,'second-device-csrf',now+3600,now,now);
  let response=await call(bindings,'/api/v1/slm/sessions',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{client_key:'device-session-001',level:2,lesson_id:'lesson-1',current_word_id:'WORD-A',section:'independent_writing',question_position:2,answers:[{word_id:'WORD-A',answer:'你'}],expected_revision:0}});
  assert.equal(response.status,200);const saved=await response.json();assert.equal(saved.revision,1);
  response=await call(bindings,'/api/v1/slm/sessions',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{client_key:'device-session-001',level:2,lesson_id:'lesson-1',current_word_id:'WORD-A',question_position:2,answers:[],expected_revision:0}});assert.equal(response.status,409);
  bindings.DB.sqlite.prepare('INSERT INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)').run('PRIVATE-5','{}');bindings.DB.sqlite.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal) VALUES(5,?,0)').run('PRIVATE-5');bindings.DB.sqlite.prepare('INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(5,?,0,?,?,?)').run('private-lesson','Private','Частный','Махфӣ');bindings.DB.sqlite.prepare('INSERT INTO slm_lesson_words(level,lesson_id,word_id,ordinal) VALUES(5,\'private-lesson\',\'PRIVATE-5\',0)').run();bindings.DB.sqlite.prepare('INSERT INTO slm_learning_sessions(id,user_id,client_key,level,lesson_id,current_word_id,question_position,created_at,updated_at) VALUES(?,?,?,?,?,?,0,?,?)').run('private-session',owner.id,'private-session-key',5,'private-lesson','PRIVATE-5',now,now);
  const concurrent = await Promise.all([3,4].map(question_position=>call(bindings,'/api/v1/slm/sessions',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{client_key:'device-session-001',level:2,lesson_id:'lesson-1',current_word_id:'WORD-A',section:'independent_writing',question_position,answers:[],expected_revision:1}})));
  assert.deepEqual(concurrent.map(item=>item.status).sort(),[200,409]);
  response=await call(bindings,'/api/v1/slm/sessions',{cookie:`soyint_session=${deviceToken}`});assert.equal(response.status,200);const resumed=(await response.json()).sessions;assert.equal(resumed.length,1);assert.equal(resumed[0].level,2);
  response=await call(bindings,'/api/v1/slm/sessions',{cookie:owner.cookie});assert.equal(response.status,200);assert.ok([3,4].includes((await response.json()).sessions[0].question_position));
  bindings.DB.sqlite.prepare("UPDATE slm_learning_sessions SET status='completed' WHERE user_id=? AND client_key='device-session-001'").run(owner.id);
  response=await call(bindings,'/api/v1/slm/sessions?client_key=device-session-001',{cookie:owner.cookie});assert.equal((await response.json()).sessions[0].status,'completed');
  response=await call(bindings,'/api/v1/slm/sessions',{cookie:other.cookie});assert.deepEqual((await response.json()).sessions,[]);
  response=await call(bindings,'/api/v1/slm/sessions',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{client_key:'private-level-5',level:5,lesson_id:'lesson-5',question_position:0,answers:[],expected_revision:0}});assert.equal(response.status,422);
  bindings.DB.sqlite.close();
});

test('progress is deduplicated, revision guarded, and client cannot assert mastery',async()=>{
  const bindings=env();bindings.DB.migrate();seedLesson(bindings.DB.sqlite);const owner=await addUser(bindings,'slm-progress');
  let response=await call(bindings,'/api/v1/slm/progress',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,word_id:'WORD-A',state:'MASTERED',expected_revision:0}});assert.equal(response.status,422);
  response=await call(bindings,'/api/v1/slm/progress',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,word_id:'WORD-A',state:'LEARNING',expected_revision:0}});assert.equal(response.status,200);
  response=await call(bindings,'/api/v1/slm/progress',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,word_id:'WORD-A',state:'LEARNING',expected_revision:0}});assert.equal(response.status,409);
  assert.equal(bindings.DB.sqlite.prepare('SELECT state,revision FROM slm_vocabulary_progress WHERE user_id=?').get(owner.id).state,'LEARNING');
  assert.throws(()=>bindings.DB.sqlite.prepare("UPDATE slm_vocabulary_progress SET state='MASTERED' WHERE user_id=?").run(owner.id),/mastery_requires_delayed_assessment/);
  bindings.DB.sqlite.close();
});

test('writing autosave is owner-scoped and idempotent without trusting client evaluation',async()=>{
  const bindings=env();bindings.DB.migrate();seedLesson(bindings.DB.sqlite);const owner=await addUser(bindings,'slm-writing');
  const body={level:2,word_id:'WORD-A',mode:'independent',idempotency_key:'attempt-key-0001',input:{strokes:[[1,2],[3,4]]},result:{passed:true,score:100}};
  let response=await call(bindings,'/api/v1/slm/writing-attempts',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body});assert.equal(response.status,201);
  const row=bindings.DB.sqlite.prepare('SELECT result_json,input_json FROM slm_writing_attempts WHERE user_id=?').get(owner.id);assert.equal(row.result_json,null);assert.equal(JSON.parse(row.input_json).strokes.length,2);
  response=await call(bindings,'/api/v1/slm/writing-attempts',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body});assert.equal(response.status,200);assert.equal((await response.json()).duplicate,true);
  response=await call(bindings,'/api/v1/slm/writing-attempts',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{...body,input:{strokes:[]}}});assert.equal(response.status,409);
  bindings.DB.sqlite.close();
});

test('only first passing initial assessment creates immutable seven-day timestamp',async()=>{
  const db=new TestD1();db.migrate();seedLesson(db.sqlite);const owner=await addUser({DB:db},'slm-retention');
  db.sqlite.prepare("INSERT INTO slm_assessment_attempts(id,user_id,level,lesson_id,kind,status,idempotency_key,passed,created_at,submitted_at) VALUES('failed',?,2,'lesson-1','initial','submitted','failed-key',0,?,?)").run(owner.id,now,now);
  assert.equal(await persistInitialPass(db,'failed',now+10),false);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM slm_retention_schedules').get().n,0);
  for (const [id,key,at] of [['pass-one','pass-key-1',now+100],['pass-two','pass-key-2',now+500]]) {
    db.sqlite.prepare("INSERT INTO slm_assessment_attempts(id,user_id,level,lesson_id,kind,status,idempotency_key,passed,created_at,submitted_at) VALUES(?,?,2,'lesson-1','initial','submitted',?,1,?,?)").run(id,owner.id,key,at,at);
    assert.equal(await persistInitialPass(db,id,at),true);
  }
  const schedule=db.sqlite.prepare('SELECT first_passed_at,eligible_at,initial_attempt_id FROM slm_retention_schedules').get();assert.equal(schedule.first_passed_at,now+100);assert.equal(schedule.eligible_at,now+100+604800);assert.equal(schedule.initial_attempt_id,'pass-one');
  assert.throws(()=>db.sqlite.prepare('UPDATE slm_retention_schedules SET eligible_at=eligible_at+1').run(),/retention_schedule_immutable/);
  db.sqlite.close();
});

test('delayed assessment results alone may establish mastery; failed word enters its level pool',async()=>{
  const db=new TestD1();db.migrate();seedLesson(db.sqlite);
  db.sqlite.prepare('INSERT INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)').run('WORD-B','{}');db.sqlite.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal) VALUES(2,?,1)').run('WORD-B');db.sqlite.prepare('INSERT INTO slm_lesson_words(level,lesson_id,word_id,ordinal) VALUES(2,\'lesson-1\',?,1)').run('WORD-B');
  const owner=await addUser({DB:db},'slm-delayed');
  db.sqlite.prepare("INSERT INTO slm_assessment_attempts(id,user_id,level,lesson_id,kind,status,idempotency_key,passed,created_at,submitted_at) VALUES('initial',?,2,'lesson-1','initial','submitted','initial-key',1,?,?)").run(owner.id,now-604800,now-604800);
  assert.equal(await persistInitialPass(db,'initial',now-604800),true);
  db.sqlite.prepare("INSERT INTO slm_assessment_attempts(id,user_id,level,lesson_id,kind,status,idempotency_key,passed,created_at,submitted_at) VALUES('delayed',?,2,'lesson-1','delayed','submitted','delayed-key',0,?,?)").run(owner.id,now,now);
  db.sqlite.prepare("INSERT INTO slm_vocabulary_progress(user_id,level,word_id,state,revision,updated_at) VALUES(?,2,'WORD-A','LEARNING',1,?)").run(owner.id,now);
  db.sqlite.prepare('UPDATE slm_assessment_attempts SET result_json=? WHERE id=?').run(
    JSON.stringify({questions:{hanzi_translation:[],pinyin_hanzi:[],independent_writing:[]}}),'delayed');
  const sections=['hanzi_translation','pinyin_hanzi','independent_writing'].map(section=>({section,passed:true}));
  assert.equal(await persistDelayedResults(db,'delayed',[{word_id:'WORD-A',sections}],now-1),false);
  const failedSections=sections.map((item,index)=>({...item,passed:index!==1}));
  assert.equal(await persistDelayedResults(db,'delayed',[{word_id:'WORD-A',sections},{word_id:'WORD-B',sections:failedSections}],now+5),true);
  assert.equal(await persistDelayedResults(db,'delayed',[{word_id:'WORD-A',sections}],now+6),false);
  assert.equal(db.sqlite.prepare('SELECT state FROM slm_vocabulary_progress WHERE user_id=?').get(owner.id).state,'MASTERED');
  assert.equal(db.sqlite.prepare('SELECT state FROM slm_vocabulary_progress WHERE user_id=? AND word_id=\'WORD-B\'').get(owner.id).state,'NEEDS_REVIEW');
  assert.equal(db.sqlite.prepare('SELECT level FROM slm_recovery_pool WHERE user_id=? AND word_id=?').get(owner.id,'WORD-B').level,2);
  db.sqlite.close();
});

test('certificate eligibility and issuance require a submitted passing exam and issued fields are immutable',async()=>{
  const db=new TestD1();db.migrate();const owner=await addUser({DB:db},'slm-certificate');
  db.sqlite.prepare("INSERT INTO slm_final_exams(id,user_id,level,idempotency_key,status,selected_words_json,passed,created_at,submitted_at) VALUES('exam',?,2,'exam-key','submitted','[]',1,?,?)").run(owner.id,now,now);
  db.sqlite.prepare("INSERT INTO slm_certificate_eligibility(user_id,level,exam_id,eligible_at,status) VALUES(?,2,'exam',?,'eligible')").run(owner.id,now);
  db.sqlite.prepare("INSERT INTO slm_certificates(id,certificate_number,user_id,level,exam_id,recipient_name,result_json,issued_at) VALUES('cert','SOY-2-0001',?,2,'exam','Sample Learner','{}',?)").run(owner.id,now);
  assert.throws(()=>db.sqlite.prepare("UPDATE slm_certificates SET recipient_name='Changed' WHERE id='cert'").run(),/certificate_immutable/);
  db.sqlite.prepare("INSERT INTO slm_final_exams(id,user_id,level,idempotency_key,status,selected_words_json,passed,created_at,submitted_at) VALUES('failed-exam',?,2,'failed-exam-key','submitted','[]',0,?,?)").run(owner.id,now,now);
  assert.throws(()=>db.sqlite.prepare("INSERT INTO slm_certificate_eligibility(user_id,level,exam_id,eligible_at,status) VALUES(?,3,'failed-exam',?,'eligible')").run(owner.id,now),/certificate_requires_verified_exam/);
  db.sqlite.close();
});

test('rollback removes only SLM tables and a pre-migration snapshot restores original data',()=>{
  const dir=mkdtempSync(join(tmpdir(),'slm-backup-')),snapshot=join(dir,'before.sqlite'),db=new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync(resolve('migrations','0001_initial.sql'),'utf8'));
    db.prepare("INSERT INTO users(id,email,password_hash,password_salt,created_at,updated_at) VALUES('restore','restore@example.invalid','hash','salt',1,1)").run();
    db.exec(`VACUUM INTO '${snapshot}'`);db.exec(readFileSync(resolve('migrations','0017_slm_learning_persistence.sql'),'utf8'));
    db.exec(readFileSync(resolve('migrations','rollback/0017_slm_learning_persistence.sql'),'utf8'));
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name LIKE 'slm_%'").get().n,0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM users WHERE id='restore'").get().n,1);
    const restored=new DatabaseSync(snapshot);assert.equal(restored.prepare("SELECT password_hash FROM users WHERE id='restore'").get().password_hash,'hash');restored.close();
  } finally { db.close();rmSync(dir,{recursive:true,force:true}); }
});

test('0019 assessment revision metadata migration rolls back without dropping attempts',()=>{
  const db=new TestD1();db.migrate();db.sqlite.prepare("INSERT INTO users(id,email,password_hash,password_salt,created_at,updated_at) VALUES('revision-owner','revision@example.invalid','hash','salt',?,?)").run(now,now);
  db.sqlite.prepare("INSERT INTO slm_assessment_attempts(id,user_id,level,kind,status,idempotency_key,created_at) VALUES('revision-attempt','revision-owner',1,'initial','in_progress','revision-key',?)").run(now);
  db.sqlite.exec(readFileSync(resolve('migrations/rollback/0019_slm_assessment_revision.sql'),'utf8'));
  const columns=db.sqlite.prepare('PRAGMA table_info(slm_assessment_attempts)').all().map(row=>row.name);
  assert.equal(columns.includes('revision'),false);assert.equal(columns.includes('section'),false);assert.equal(columns.includes('question_position'),false);
  assert.equal(db.sqlite.prepare('SELECT id FROM slm_assessment_attempts WHERE id=\'revision-attempt\'').get().id,'revision-attempt');db.sqlite.close();
});

test('published writing practice persists authoritative results and prevents duplicate progression', async()=>{
  const bindings=env();bindings.DB.migrate();
  const seed=execFileSync('python3',['tools/build_slm_curriculum_seed.py'],{cwd:resolve('../..'),encoding:'utf8',maxBuffer:32*1024*1024});
  bindings.DB.sqlite.exec(seed);
  const owner=await addUser(bindings,'practice-owner','4');
  const other=await addUser(bindings,'practice-other','4');
  const lessonId='hsk-1-v2-lesson-001',sessionPath='/api/v1/slm/sessions',practice='/api/v1/slm/writing-practice';
  const auth={cookie:owner.cookie,csrf:owner.csrf};
  const response=await call(bindings,'/api/v1/slm/lesson-words?level=1&lesson_id='+lessonId,auth);
  assert.equal(response.status,200);
  const {records}=await response.json();
  assert.ok(records.length>=9&&records.length<=11);
  const base={client_key:'practice-session',level:1,lesson_id:lessonId,answers:[]};
  const save=(word,ordinal,revision,answers=[])=>call(bindings,sessionPath,{...auth,method:'PUT',
    body:{...base,current_word_id:word.word_id,question_position:ordinal,expected_revision:revision,answers}});
  assert.equal((await save(records[1],1,0)).status,422);
  const session=await (await save(records[0],0,0)).json();
  assert.ok(session.id);
  assert.equal((await save(records[1],1,1)).status,422);
  assert.equal((await save(records[0],0,1,[{phase:'complete'}])).status,422);
  let id=0;
  async function attempt(word,mode,cells,extra={},who=auth){
    const body={session_id:session.id,level:1,word_id:word.word_id,mode,
      idempotency_key:'practice-'+(++id),cells,...extra};
    const result=await call(bindings,practice,{...who,method:'POST',body});
    return {status:result.status,...await result.json()};
  }
  const drawing=(word,delta)=>writingCharacters(word.hanzi).map(char=>WRITING_ASSETS[char].medians.map(
    stroke=>stroke.map(([x,y])=>[x/1024,(900-y)/1024].map(n=>Math.min(1000,Math.max(0,Math.round(n*1000+delta)))))));
  async function guide(word){
    assert.equal((await attempt(word,'independent',[],{skip:true})).status,409);
    const empty=await attempt(word,'guided',writingCharacters(word.hanzi).map(()=>[]),{result:{outcome:'passed'}});
    assert.equal(empty.grade.reason,'empty');
    assert.equal(empty.receipt.guided,0);
    for(const delta of [0,10,-10]){
      const key='authentic-guided-'+word.word_id+'-'+delta;
      const tested=await attempt(word,'guided',drawing(word,delta),{idempotency_key:key});
      assert.equal(tested.grade?.outcome,'passed');
      const retry=await attempt(word,'guided',drawing(word,delta),{idempotency_key:key});
      assert.equal(retry.duplicate,true);
      assert.equal(retry.receipt.guided,tested.receipt.guided);
      assert.equal((await attempt(word,'guided',drawing(word,delta))).status,409);
    }
    assert.equal((await attempt(word,'guided',drawing(word,16))).status,409);
  }
  await guide(records[0]);
  const independent=await attempt(records[0],'independent',writingCharacters(records[0].hanzi).map(()=>[[[0,0],[1000,1000]]]));
  assert.equal(independent.receipt.independent,'failed');
  const independentRetry=await attempt(records[0],'independent',drawing(records[0],0));
  assert.equal(independentRetry.grade.outcome,'passed');
  assert.equal(independentRetry.receipt.independent,'passed');
  assert.equal((await save(records[1],1,1)).status,200);
  await guide(records[1]);
  const skipped=await attempt(records[1],'independent',[],{skip:true});
  assert.equal(skipped.receipt.independent,'skipped');
  const skippedRetry=await attempt(records[1],'independent',drawing(records[1],0));
  assert.equal(skippedRetry.grade.outcome,'passed');
  assert.equal(skippedRetry.receipt.independent,'passed');
  assert.equal((await save(records[2],2,2)).status,200);
  await guide(records[2]);
  const concurrent=await Promise.all([
    attempt(records[2],'independent',drawing(records[2],5)),
    attempt(records[2],'independent',drawing(records[2],8))
  ]);
  assert.deepEqual(concurrent.map(item=>item.status).sort(),[201,409]);
  const prematureComplete=await save(records[2],2,3,[{word_id:records[2].word_id,phase:'complete'}]);assert.equal(prematureComplete.status,422);assert.equal((await prematureComplete.json()).error,'writing_practice_required');assert.equal(bindings.DB.sqlite.prepare('SELECT status FROM slm_learning_sessions WHERE id=?').get(session.id).status,'in_progress');
  const secondDevice='second-practice-device';
  bindings.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)')
    .run(await digest(secondDevice),owner.id,'second-practice-csrf',now+3600,now,now);
  const view=practice+'?session_id='+session.id;
  const restored=await (await call(bindings,view,{cookie:'soyint_session='+secondDevice})).json();
  assert.deepEqual(records.slice(0,3).map(word=>restored.receipts[word.word_id].independent),['passed','passed','passed']);
  const outcomes=bindings.DB.sqlite.prepare("SELECT word_id,json_extract(result_json,'$.outcome') AS outcome FROM slm_writing_attempts WHERE session_id=? AND mode='independent' ORDER BY created_at,rowid").all(session.id);
  assert.deepEqual(outcomes.filter(row=>row.word_id===records[0].word_id).map(row=>row.outcome),['failed','passed']);
  assert.deepEqual(outcomes.filter(row=>row.word_id===records[1].word_id).map(row=>row.outcome),['skipped','passed']);
  assert.equal((await call(bindings,view,{cookie:other.cookie})).status,404);
  assert.equal((await attempt(records[2],'guided',drawing(records[2],15),{},other)).status,422);
  bindings.DB.sqlite.close();
});

test('legacy Hanzi Writer pointer traces pass guided grading, persist idempotently, and unlock automatic lesson advance',async()=>{
  const bindings=env();bindings.DB.migrate();const db=bindings.DB.sqlite;
  const owner=await addUser(bindings,'legacy-pointer-owner','1');
  const lessonId='legacy-pointer-guided-lesson';
  db.prepare('INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(1,?,0,?,?,?)').run(lessonId,'Lesson','Урок','Дарс');
  const lessonWords=[['LEGACY-THREE','三'],['LEGACY-NEXT','好']];
  for(const [ordinal,[wordId,hanzi]] of lessonWords.entries()){
    const payload=JSON.stringify({word_id:wordId,hanzi,pinyin:'',meaning_en:[],meaning_ru:[],meaning_tg:[]});
    db.prepare('INSERT INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)').run(wordId,payload);
    db.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal,public_payload_json) VALUES(1,?,?,?)').run(wordId,ordinal,payload);
    db.prepare('INSERT INTO slm_lesson_words(level,lesson_id,word_id,ordinal) VALUES(1,?,?,?)').run(lessonId,wordId,ordinal);
  }
  const started=await call(bindings,'/api/v1/slm/sessions',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{
    client_key:'legacy-pointer-device',level:1,lesson_id:lessonId,current_word_id:'LEGACY-THREE',section:null,question_position:0,answers:[],expected_revision:0,
  }});
  assert.equal(started.status,200);const session=await started.json();
  const reference=WRITING_ASSETS['三'];assert.ok(reference);
  const scale=280/1024,yOrigin=320-(20+124*scale),clamp=n=>Math.max(0,Math.min(1000,Math.round(n)));
  // This is the exact SVG Positioner -> normalizeLegacyStroke transform used by HanziQuizPad.
  // A 20px touch offset is locally accepted by the bundled Hanzi Writer quiz.
  const pointerTrace=(offsetX,offsetY)=>[reference.medians.map(stroke=>stroke.map(([x,y])=>{
    const pointerX=20+x*scale+offsetX,pointerY=yOrigin-y*scale+offsetY;
    const hanziX=(pointerX-20)/scale,hanziY=(yOrigin-pointerY)/scale;
    return [clamp(hanziX/1024*1000),clamp((900-hanziY)/1024*1000)];
  }))];
  const offsets=[[20,20],[-20,20],[20,-20]];
  for(let index=0;index<offsets.length;index++){
    const [offsetX,offsetY]=offsets[index],body={session_id:session.id,level:1,word_id:'LEGACY-THREE',mode:'guided',idempotency_key:`legacy-pointer-pass-${index+1}`,cells:pointerTrace(offsetX,offsetY)};
    const response=await call(bindings,'/api/v1/slm/writing-practice',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body});
    assert.equal(response.status,201);const result=await response.json();assert.equal(result.grade.outcome,'passed');assert.equal(result.receipt.guided,index+1);
    if(index===0){
      const retry=await call(bindings,'/api/v1/slm/writing-practice',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body});
      assert.equal(retry.status,200);const duplicate=await retry.json();assert.equal(duplicate.duplicate,true);assert.equal(duplicate.receipt.guided,1);
    }
  }
  const persisted=await call(bindings,`/api/v1/slm/writing-practice?session_id=${session.id}`,{cookie:owner.cookie});
  assert.equal(persisted.status,200);assert.equal((await persisted.json()).receipts['LEGACY-THREE'].guided,3);
  const scoped=await call(bindings,`/api/v1/slm/writing-practice?session_id=${session.id}&word_id=LEGACY-THREE`,{cookie:owner.cookie});
  assert.equal(scoped.status,200);assert.deepEqual(Object.keys((await scoped.json()).receipts),['LEGACY-THREE']);
  const absent=await call(bindings,`/api/v1/slm/writing-practice?session_id=${session.id}&word_id=LEGACY-NEXT`,{cookie:owner.cookie});
  assert.deepEqual((await absent.json()).receipts,{});
  const advanced=await call(bindings,'/api/v1/slm/sessions',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{
    client_key:'legacy-pointer-device',level:1,lesson_id:lessonId,current_word_id:'LEGACY-NEXT',section:null,question_position:1,answers:[],expected_revision:1,
  }});
  assert.equal(advanced.status,200);
  const restored=await call(bindings,'/api/v1/slm/sessions?client_key=legacy-pointer-device',{cookie:owner.cookie});
  assert.equal(restored.status,200);assert.equal((await restored.json()).sessions[0].current_word_id,'LEGACY-NEXT');
  db.close();
});

test('initial SLM assessment is lesson-gated, owner-scoped, resumable and server-scored',async()=>{
  const bindings=env();bindings.DB.migrate();const db=bindings.DB.sqlite,lesson='hsk-2-lesson-001';db.prepare('INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(2,?,0,?,?,?)').run(lesson,'Lesson','Урок','Дарс');const owner=await addUser(bindings,'assessment-owner'),other=await addUser(bindings,'assessment-other');
  const samples=['你','好','我','他','她','们','是','有','在','不'];
  for(let i=0;i<10;i++){
    const id=`ASSESS-${i}`,payload={hanzi:samples[i],pinyin:`word${i}`,meaning_en:[{value:`meaning ${i}`,verification_status:'founder_approved'}],meaning_ru:[{value:`значение ${i}`,verification_status:'founder_approved'}],meaning_tg:[{value:`маъно ${i}`,verification_status:'founder_approved'}]};
    db.prepare('INSERT INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)').run(id,JSON.stringify(payload));db.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal,public_payload_json) VALUES(2,?,?,?)').run(id,i,JSON.stringify(payload));db.prepare('INSERT INTO slm_lesson_words(level,lesson_id,word_id,ordinal) VALUES(2,?,?,?)').run(lesson,id,i);
  }
  let response=await call(bindings,'/api/v1/slm/assessments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,lesson_id:lesson,kind:'initial',idempotency_key:'assessment-start-001'}});assert.equal(response.status,409);
  db.prepare("INSERT INTO slm_learning_sessions(id,user_id,client_key,level,lesson_id,answers_json,status,created_at,updated_at) VALUES('assessment-session',?,'assessment-session-1',2,?,'[{\"phase\":\"complete\"}]','completed',?,?)").run(owner.id,lesson,now,now);
  response=await call(bindings,'/api/v1/slm/assessments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,lesson_id:lesson,kind:'initial',idempotency_key:'assessment-start-001'}});assert.equal(response.status,409);assert.equal((await response.json()).error,'writing_practice_required');
  const receipt=db.prepare("INSERT INTO slm_writing_attempts(id,user_id,level,word_id,session_id,mode,idempotency_key,input_json,result_json,created_at) VALUES(?,?,2,?,'assessment-session','guided',?,'{}',?,?)");
  for(let i=0;i<10;i++)for(let j=0;j<3;j++)receipt.run(`receipt-${i}-${j}`,owner.id,`ASSESS-${i}`,`receipt-key-${i}-${j}`,JSON.stringify({outcome:'passed',version:'slm-median-1'}),now);
  seedVerifiedSession(db,'assessment-session');
  response=await call(bindings,'/api/v1/slm/assessments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,lesson_id:lesson,kind:'initial',idempotency_key:'assessment-start-001'}});assert.equal(response.status,201);const attempt=await response.json();
  assert.equal(attempt.questions.hanzi_translation.length,10);assert.equal(attempt.questions.pinyin_hanzi.length,10);assert.equal(attempt.questions.independent_writing.length,10);assertNoScoringMaterialInQuestions(attempt.questions);
  const q=attempt.questions.hanzi_translation[0],answerBody={attempt_id:attempt.attempt_id,expected_revision:attempt.revision,section:'hanzi_translation',word_id:q.word_id,answer:0,question_position:0};
  response=await call(bindings,'/api/v1/slm/assessment',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:answerBody});assert.equal(response.status,200);assert.equal((await response.json()).answers.hanzi_translation[q.word_id],0);
  response=await call(bindings,'/api/v1/slm/assessment',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:answerBody});assert.equal(response.status,409);
  response=await call(bindings,`/api/v1/slm/assessment?attempt_id=${attempt.attempt_id}`,{cookie:owner.cookie});const restored=await response.json();assert.equal(restored.answers.hanzi_translation[q.word_id],0);assert.deepEqual(restored.questions,attempt.questions);assertNoScoringMaterialInQuestions(restored.questions);
  response=await call(bindings,`/api/v1/slm/assessment?attempt_id=${attempt.attempt_id}`,{cookie:other.cookie});assert.equal(response.status,404);
  response=await call(bindings,`/api/v1/slm/assessment?attempt_id=${attempt.attempt_id}`,{cookie:owner.cookie});assert.equal(response.status,200);assert.equal((await response.json()).attempt_id,attempt.attempt_id);
  response=await call(bindings,'/api/v1/slm/assessment/submit',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:attempt.attempt_id}});assert.equal(response.status,200);const result=await response.json();assert.equal(result.passed,false);assert.equal(result.score.required,6);assert.equal(db.prepare('SELECT COUNT(*) n FROM slm_verified_retention_schedules').get().n,0);
  response=await call(bindings,'/api/v1/slm/assessments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,lesson_id:lesson,kind:'initial',idempotency_key:'assessment-pass-001'}});assert.equal(response.status,201);const passing=await response.json(),stored=JSON.parse(db.prepare('SELECT result_json FROM slm_assessment_attempts WHERE id=?').get(passing.attempt_id).result_json),correct=stored.questions;
  let revision=passing.revision;
  const passIds=correct.independent_writing.slice(0,6).map(q=>q.word_id);
  for(const section of ['hanzi_translation','pinyin_hanzi'])for(const wordId of passIds){const q=correct[section].find(row=>row.word_id===wordId);
    response=await call(bindings,'/api/v1/slm/assessment',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:passing.attempt_id,expected_revision:revision,section,word_id:q.word_id,answer:q.answer,question_position:0}});assert.equal(response.status,200);revision=(await response.json()).revision;
  }
  for(const q of correct.independent_writing.filter(q=>passIds.includes(q.word_id))){
    const cells=writingCharacters(q.hanzi).map(char=>WRITING_ASSETS[char].medians.map(stroke=>stroke.map(([x,y])=>[Math.round(Math.max(0,Math.min(1000,x/1024*1000))),Math.round(Math.max(0,Math.min(1000,(900-y)/1024*1000)))])));
    response=await call(bindings,'/api/v1/slm/assessment',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:passing.attempt_id,expected_revision:revision,section:'independent_writing',word_id:q.word_id,answer:{cells},question_position:0}});assert.equal(response.status,200);revision=(await response.json()).revision;
  }
  response=await call(bindings,'/api/v1/slm/assessment/submit',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:passing.attempt_id}});assert.equal(response.status,200);const passed=await response.json();assert.equal(passed.passed,true);assert.equal(passed.score.passed,6);assert.equal(db.prepare('SELECT eligible_at-first_passed_at seconds FROM slm_verified_retention_schedules').get().seconds,604800);assert.equal(db.prepare("SELECT COUNT(*) n FROM slm_vocabulary_progress WHERE state='MASTERED'").get().n,0);
  response=await call(bindings,'/api/v1/slm/assessment/submit',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:passing.attempt_id}});assert.equal(response.status,200);assert.equal((await response.json()).duplicate,true);assert.equal(db.prepare('SELECT COUNT(*) n FROM slm_verified_retention_schedules').get().n,1);
  const schedule=db.prepare('SELECT eligible_at FROM slm_verified_retention_schedules').get(),originalNow=Date.now;
  db.prepare('UPDATE sessions SET expires_at=? WHERE user_id=?').run(schedule.eligible_at+40*86400,owner.id);
  db.prepare('UPDATE sessions SET expires_at=? WHERE user_id=?').run(schedule.eligible_at+40*86400,other.id);
  try {
    Date.now=()=> (schedule.eligible_at-1)*1000;
    response=await call(bindings,'/api/v1/slm/assessments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,lesson_id:lesson,kind:'delayed',idempotency_key:'delayed-too-early',client_now:schedule.eligible_at+999999}});assert.equal(response.status,403);
    response=await call(bindings,'/api/v1/slm/retention?level=2',{cookie:owner.cookie});assert.deepEqual((await response.json()).available,[]);
    Date.now=()=> schedule.eligible_at*1000;
    const starts=await Promise.all(['delayed-start-001','delayed-start-002'].map(idempotency_key=>call(bindings,'/api/v1/slm/assessments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,lesson_id:lesson,kind:'delayed',idempotency_key}})));
    assert.equal(starts.filter(item=>item.status===201).length,1);assert.ok(starts.every(item=>[201,404,409].includes(item.status)));const delayed=await starts.find(item=>item.status===201).json();assert.equal(delayed.questions.hanzi_translation.length,10);assert.equal(delayed.questions.pinyin_hanzi.length,10);assert.equal(delayed.questions.independent_writing.length,10);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM slm_verified_retention_schedules WHERE status='in_progress'").get().n,1);
    response=await call(bindings,'/api/v1/slm/retention?level=2',{cookie:owner.cookie});assert.equal((await response.json()).available[0].attempt_id,delayed.attempt_id);
    response=await call(bindings,`/api/v1/slm/assessment?attempt_id=${delayed.attempt_id}`,{cookie:other.cookie});assert.equal(response.status,404);
    const delayedStored=JSON.parse(db.prepare('SELECT result_json FROM slm_assessment_attempts WHERE id=?').get(delayed.attempt_id).result_json),delayedQuestions=delayedStored.questions;
    const delayedWord=delayedQuestions.independent_writing[0].word_id;let delayedRevision=delayed.revision;
    for(const section of ['hanzi_translation','pinyin_hanzi']){const q=delayedQuestions[section].find(item=>item.word_id===delayedWord);response=await call(bindings,'/api/v1/slm/assessment',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:delayed.attempt_id,expected_revision:delayedRevision,section,word_id:delayedWord,answer:q.answer}});assert.equal(response.status,200);delayedRevision=(await response.json()).revision;}
    const writeQ=delayedQuestions.independent_writing.find(item=>item.word_id===delayedWord),cells=writingCharacters(writeQ.hanzi).map(char=>WRITING_ASSETS[char].medians.map(stroke=>stroke.map(([x,y])=>[Math.round(Math.max(0,Math.min(1000,x/1024*1000))),Math.round(Math.max(0,Math.min(1000,(900-y)/1024*1000)))])));
    response=await call(bindings,'/api/v1/slm/assessment',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:delayed.attempt_id,expected_revision:delayedRevision,section:'independent_writing',word_id:delayedWord,answer:{cells}}});assert.equal(response.status,200);
    response=await call(bindings,'/api/v1/slm/assessment/submit',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:delayed.attempt_id}});assert.equal(response.status,200);const delayedResult=await response.json();assert.equal(delayedResult.passed,false);assert.equal(delayedResult.score.passed,1);assert.equal(delayedResult.score.required,9);assert.equal(db.prepare("SELECT state FROM slm_vocabulary_progress WHERE user_id=? AND word_id=?").get(owner.id,delayedWord).state,'MASTERED');assert.equal(db.prepare("SELECT COUNT(*) n FROM slm_vocabulary_progress WHERE user_id=? AND state='NEEDS_REVIEW'").get(owner.id).n,9);assert.equal(db.prepare('SELECT COUNT(*) n FROM slm_recovery_pool WHERE user_id=?').get(owner.id).n,9);assert.equal(db.prepare("SELECT status FROM slm_verified_retention_schedules WHERE user_id=?").get(owner.id).status,'scheduled');assert.equal(db.prepare('SELECT eligible_at FROM slm_verified_retention_schedules WHERE user_id=?').get(owner.id).eligible_at,schedule.eligible_at);
    response=await call(bindings,`/api/v1/slm/assessment?attempt_id=${delayed.attempt_id}`,{cookie:other.cookie});assert.equal(response.status,404);
    response=await call(bindings,'/api/v1/slm/assessment/submit',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:delayed.attempt_id}});assert.equal(response.status,200);assert.equal((await response.json()).duplicate,true);assert.equal(db.prepare('SELECT COUNT(*) n FROM slm_recovery_pool WHERE user_id=?').get(owner.id).n,9);assert.equal(db.prepare("SELECT status FROM slm_verified_retention_schedules WHERE user_id=?").get(owner.id).status,'scheduled');
    const retries=await Promise.all(['delayed-retry-001','delayed-retry-002'].map(idempotency_key=>call(bindings,'/api/v1/slm/assessments',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{level:2,lesson_id:lesson,kind:'delayed',idempotency_key}})));
    assert.equal(retries.filter(item=>item.status===201).length,1);assert.ok(retries.every(item=>[201,404,409].includes(item.status)));
    const retry=await retries.find(item=>item.status===201).json();assert.notEqual(retry.attempt_id,delayed.attempt_id);assert.equal(db.prepare('SELECT eligible_at FROM slm_verified_retention_schedules WHERE user_id=?').get(owner.id).eligible_at,schedule.eligible_at);assert.equal(db.prepare("SELECT status FROM slm_verified_retention_schedules WHERE user_id=?").get(owner.id).status,'in_progress');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM slm_assessment_attempts WHERE user_id=? AND kind='delayed'").get(owner.id).n,2);
    response=await call(bindings,'/api/v1/slm/assessment/submit',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:delayed.attempt_id}});assert.equal(response.status,200);assert.equal((await response.json()).duplicate,true);assert.equal(db.prepare("SELECT delayed_attempt_id FROM slm_verified_retention_schedules WHERE user_id=?").get(owner.id).delayed_attempt_id,retry.attempt_id);
    const retryData=JSON.parse(db.prepare('SELECT result_json FROM slm_assessment_attempts WHERE id=?').get(retry.attempt_id).result_json),retryQuestions=retryData.questions;let retryRevision=retry.revision;
    for(const section of ['hanzi_translation','pinyin_hanzi'])for(const q of retryQuestions[section]){response=await call(bindings,'/api/v1/slm/assessment',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:retry.attempt_id,expected_revision:retryRevision,section,word_id:q.word_id,answer:q.answer}});assert.equal(response.status,200);retryRevision=(await response.json()).revision;}
    for(const q of retryQuestions.independent_writing){const cells=writingCharacters(q.hanzi).map(char=>WRITING_ASSETS[char].medians.map(stroke=>stroke.map(([x,y])=>[Math.round(Math.max(0,Math.min(1000,x/1024*1000))),Math.round(Math.max(0,Math.min(1000,(900-y)/1024*1000)))])));response=await call(bindings,'/api/v1/slm/assessment',{method:'PUT',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:retry.attempt_id,expected_revision:retryRevision,section:'independent_writing',word_id:q.word_id,answer:{cells}}});assert.equal(response.status,200);retryRevision=(await response.json()).revision;}
    response=await call(bindings,'/api/v1/slm/assessment/submit',{method:'POST',cookie:owner.cookie,csrf:owner.csrf,body:{attempt_id:retry.attempt_id}});assert.equal(response.status,200);const retryResult=await response.json();assert.equal(retryResult.passed,true);assert.equal(retryResult.score.required,9);assert.equal(db.prepare("SELECT status FROM slm_verified_retention_schedules WHERE user_id=?").get(owner.id).status,'completed');assert.equal(db.prepare('SELECT COUNT(*) n FROM slm_recovery_pool WHERE user_id=?').get(owner.id).n,0);assert.equal(db.prepare("SELECT COUNT(*) n FROM slm_vocabulary_progress WHERE user_id=? AND state='MASTERED'").get(owner.id).n,10);
  } finally {Date.now=originalNow;}
});
