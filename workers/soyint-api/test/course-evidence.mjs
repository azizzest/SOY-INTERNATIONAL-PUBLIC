import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { digest, fetch as workerFetch } from '../src/index.js';
import { adminDigest } from '../src/admin.js';
import { WRITING_REFERENCE } from '../src/writing-reference.js';
import { WRITING_ASSETS } from '../src/writing-assets.generated.js';
import { learnerStreak } from '../src/streak.js';

const files=['0001_initial.sql','0002_admin_auth.sql','0003_admin_management.sql','0004_private_curriculum.sql','0005_admin_private_documents.sql','0006_university_catalog.sql','0007_university_public_filters.sql','0008_university_admissions_costs.sql','0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql','0011_learner_onboarding_placement.sql','0012_course_certificates.sql','0013_official_certification_standard.sql','0014_server_verified_course_evidence.sql','0015_certification_policy_v2.sql','0016_learning_social.sql','0017_four_component_examinations.sql','0018_four_component_exam_policy.sql'];
class Statement{constructor(db,sql,values=[]){this.db=db;this.sql=sql;this.values=values;}bind(...values){this.values=values;return this;}first(){return this.db.sqlite.prepare(this.sql).get(...this.values)||null;}all(){return{results:this.db.sqlite.prepare(this.sql).all(...this.values)};}run(){if(/\bRETURNING\b/i.test(this.sql)){const results=this.db.sqlite.prepare(this.sql).all(...this.values);return{results,meta:{changes:results.length}};}const result=this.db.sqlite.prepare(this.sql).run(...this.values);return{meta:{changes:Number(result.changes)}};}}
class TestD1{constructor(){this.sqlite=new DatabaseSync(':memory:');this.sqlite.exec('PRAGMA foreign_keys=ON');}prepare(sql){return new Statement(this,sql);}batch(statements){this.sqlite.exec('BEGIN');try{const results=statements.map(statement=>statement.run());this.sqlite.exec('COMMIT');return results;}catch(error){this.sqlite.exec('ROLLBACK');throw error;}}migrate(){for(const file of files)this.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));}}
const origin='https://soyint.test',now=Math.floor(Date.now()/1000);
function makeEnv(){return{DB:new TestD1(),WEB_ORIGIN:origin,ADMIN_ORIGIN:'https://admin.soyint.test',RATE_LIMIT_SECRET:'isolated-evidence-test-secret',REGISTRATION_ENABLED:'false',LEGAL_APPROVED:'false',ADMIN_MFA_ENCRYPTION_KEY:'a'.repeat(64)};}
function request(path,method='GET',body,headers={}){return new Request(`${origin}${path}`,{method,headers:{Origin:origin,'Sec-Fetch-Site':'same-origin',...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function learner(env,id='evidence-learner',level='1',verifiedAt=now){const token=`learner-session-${id}`,csrf=`learner-csrf-${id}`;env.DB.sqlite.prepare("INSERT INTO users(id,email,password_hash,password_salt,display_name,language,hsk_level,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,'en',?,?,?,?)").run(id,`${id}@example.invalid`,'hash','salt','Fixture Learner',level,verifiedAt,now,now);env.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(token),id,csrf,now+3600,now,now);env.DB.sqlite.prepare("INSERT INTO learner_onboarding(user_id,status,current_level,selected_level,created_at,updated_at,completed_at) VALUES(?,'completed',?,?, ?,?,?)").run(id,Number(level),Number(level),now,now,now);return{id,cookie:`soyint_session=${token}`,csrf};}
async function admin(env,id='evidence-founder',role='Founder'){const token=`admin-session-${id}`,csrf=`admin-csrf-${id}`;env.DB.sqlite.prepare("INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,mfa_enabled,last_totp_counter,active,created_at,updated_at) VALUES(?,?,?,?,?,'cipher',1,-1,1,?,?)").run(id,`${id}@example.invalid`,'hash','salt',role,now,now);env.DB.sqlite.prepare('INSERT INTO admin_sessions(session_hash,admin_id,csrf_token,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await adminDigest(token),id,csrf,now,now+3600,now);return{id,cookie:`soyint_admin=${token}`,csrf};}
function seedCurriculum(env,level=1){const rows=JSON.parse(readFileSync(new URL(`../../../apps/chai/public/curriculum/v1/hsk-${level}.json`,import.meta.url),'utf8')).records;for(const [ordinal,row] of rows.entries())env.DB.sqlite.prepare('INSERT INTO curriculum_words(level,ordinal,word_id,payload_json) VALUES(?,?,?,?)').run(String(level),ordinal,row.word_id,JSON.stringify(row));return rows;}
const call=(env,path,{method='GET',body,cookie='',csrf='',ip='203.0.113.44'}={})=>workerFetch(request(path,method,body,{'CF-Connecting-IP':ip,...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{})}),env);
async function approveRules(env,founder,level=1){const confirmation=`APPROVE SOY-INT CERTIFICATION EVIDENCE RULES evidence-v1.0 FOR HSK ${level}`;return call(env,`/api/v1/admin/course-evidence-rules/${level}/approve`,{method:'POST',body:{confirmation},cookie:founder.cookie,csrf:founder.csrf});}

test('evidence migration is additive, leaves historical progress unverified, and seeds pending educational rules with no invented lesson mappings',async()=>{
  const db=new TestD1();for(const file of files.slice(0,11))db.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));
  db.sqlite.prepare("INSERT INTO users(id,email,password_hash,password_salt,display_name,created_at,updated_at) VALUES('legacy','legacy@example.invalid','hash','salt','Legacy',?,?)").run(now,now);
  db.sqlite.prepare("INSERT INTO progress(user_id,item_id,mode,payload_json,revision,updated_at) VALUES('legacy','word-1','reading','{\"learned\":true}',4,?)").run(now);
  for(const file of files.slice(11))db.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));
  const preserved=db.sqlite.prepare('SELECT revision,payload_json FROM progress WHERE user_id=\'legacy\'').get();assert.equal(preserved.revision,4);assert.equal(preserved.payload_json,'{"learned":true}');
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM course_lesson_word_mappings').get().n,0);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM course_evidence_rule_policies WHERE status='pending_founder_approval'").get().n,4);
  assert.equal(db.sqlite.prepare('PRAGMA foreign_key_check').all().length,0);db.sqlite.close();
});

test('vocabulary mastery is server graded, owner isolated, one-use, and rejects client progress claims',async()=>{
  const env=makeEnv();env.DB.migrate();seedCurriculum(env);const student=await learner(env),other=await learner(env,'other');
  assert.equal((await call(env,'/api/v1/learning/vocabulary/1/start',{method:'POST',body:{question_count:10}})).status,401);
  assert.equal((await call(env,'/api/v1/learning/vocabulary/1/start',{method:'POST',body:{question_count:10},cookie:student.cookie})).status,403);
  let response=await call(env,'/api/v1/learning/vocabulary/1/start',{method:'POST',body:{question_count:10},cookie:student.cookie,csrf:student.csrf});assert.equal(response.status,200);const attempt=await response.json();
  assert.equal(JSON.stringify(attempt).includes('correct_choice_id'),false);assert.equal(JSON.stringify(attempt).includes('word_id'),false);
  assert.equal((await call(env,'/api/v1/learning/vocabulary/1/submit',{method:'POST',body:{attempt_id:attempt.attempt_id,answers:[]},cookie:student.cookie,csrf:student.csrf})).status,422);
  const stored=JSON.parse(env.DB.sqlite.prepare('SELECT questions_json FROM course_vocabulary_attempts WHERE id=?').get(attempt.attempt_id).questions_json);
  const answers=stored.map((q,index)=>({question_id:q.id,choice_id:index===0?q.options.find(option=>option.id!==q.correct_choice_id).id:q.correct_choice_id}));
  assert.equal((await call(env,'/api/v1/learning/vocabulary/1/submit',{method:'POST',body:{attempt_id:attempt.attempt_id,answers},cookie:other.cookie,csrf:other.csrf})).status,409);
  response=await call(env,'/api/v1/learning/vocabulary/1/submit',{method:'POST',body:{attempt_id:attempt.attempt_id,answers},cookie:student.cookie,csrf:student.csrf});assert.equal(response.status,200);assert.equal((await response.json()).result.correct,9);
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM course_vocabulary_mastery WHERE user_id=?').get(student.id).n,9);
  assert.equal((await call(env,'/api/v1/learning/vocabulary/1/submit',{method:'POST',body:{attempt_id:attempt.attempt_id,answers:stored.map(q=>({question_id:q.id,choice_id:q.correct_choice_id}))},cookie:student.cookie,csrf:student.csrf})).status,409);
  const readiness=await call(env,'/api/v1/me/certification-requirements?level=1',{cookie:student.cookie});const cert=(await readiness.json()).certification;
  assert.equal(cert.requirements.vocabulary_mastery.completed,9);assert.equal(cert.requirements.lesson_completion,undefined);assert.equal(cert.eligible,false);
  assert.equal((await call(env,'/api/v1/learning/vocabulary/1/mastery',{method:'POST',body:{word_ids:['fake']},cookie:student.cookie,csrf:student.csrf})).status,405);
  env.DB.sqlite.close();
});

test('review test returns forgotten words to learning without deleting historical evidence',async()=>{
  const env=makeEnv();env.DB.migrate();seedCurriculum(env);const student=await learner(env);
  const learning=await (await call(env,'/api/v1/learning/vocabulary/1/start',{method:'POST',body:{question_count:10},cookie:student.cookie,csrf:student.csrf})).json();
  const original=JSON.parse(env.DB.sqlite.prepare('SELECT questions_json FROM course_vocabulary_attempts WHERE id=?').get(learning.attempt_id).questions_json);
  let response=await call(env,'/api/v1/learning/vocabulary/1/submit',{method:'POST',body:{attempt_id:learning.attempt_id,answers:original.map(q=>({question_id:q.id,choice_id:q.correct_choice_id}))},cookie:student.cookie,csrf:student.csrf});assert.equal(response.status,200);
  response=await call(env,'/api/v1/review-tests/1/start',{method:'POST',body:{},cookie:student.cookie,csrf:student.csrf});assert.equal(response.status,200);
  const review=await response.json();assert.equal(review.total,10);assert.equal(JSON.stringify(review).includes('correct_choice_id'),false);
  const questions=JSON.parse(env.DB.sqlite.prepare('SELECT questions_json FROM review_attempts WHERE id=?').get(review.attempt_id).questions_json);
  const answers=questions.map((q,i)=>({question_id:q.id,choice_id:i===0?'forgot':i===1?q.options.find(o=>o.id!=='forgot'&&o.id!==q.correct_choice_id).id:q.correct_choice_id}));
  assert.equal((await call(env,'/api/v1/review-tests/1/submit',{method:'POST',body:{attempt_id:review.attempt_id,answers},cookie:student.cookie,csrf:'bad'})).status,403);
  response=await call(env,'/api/v1/review-tests/1/submit',{method:'POST',body:{attempt_id:review.attempt_id,answers},cookie:student.cookie,csrf:student.csrf});assert.equal(response.status,200);
  const result=await response.json();assert.equal(result.finished,true);assert.equal(result.result.correct,8);assert.equal(result.result.forgotten,1);assert.equal(result.result.incorrect,1);
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM current_vocabulary_mastery WHERE user_id=? AND mastered=1').get(student.id).n,8);
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM course_vocabulary_mastery WHERE user_id=?').get(student.id).n,10);
  assert.equal((await call(env,'/api/v1/review-tests/1/submit',{method:'POST',body:{attempt_id:review.attempt_id,answers},cookie:student.cookie,csrf:student.csrf})).status,409);
  const readiness=await (await call(env,'/api/v1/me/certification-requirements?level=1',{cookie:student.cookie})).json();assert.equal(readiness.certification.requirements.vocabulary_mastery.completed,8);
  const streak=await (await call(env,'/api/v1/me/streak',{cookie:student.cookie})).json();assert.equal(streak.current,1);
  env.DB.sqlite.close();
});

test('lesson completion requires approved source mappings and all mapped items correctly answered in one owned attempt',async()=>{
  const env=makeEnv();env.DB.migrate();const words=seedCurriculum(env),student=await learner(env),founder=await admin(env);
  assert.deepEqual((await (await call(env,'/api/v1/learning/lessons/1',{cookie:student.cookie})).json()).lessons,[]);
  assert.equal((await call(env,'/api/v1/learning/lessons/1/start',{method:'POST',body:{lesson_id:'invented'},cookie:student.cookie,csrf:student.csrf})).status,404);
  for(const [index,row] of words.slice(0,4).entries()){
    const lesson='verified-lesson-1';if(index===0)env.DB.sqlite.prepare('INSERT INTO course_lesson_catalog(level,lesson_id,approved,approved_at) VALUES(1,?,1,?)').run(lesson,now);
    env.DB.sqlite.prepare("INSERT INTO course_lesson_word_mappings(level,lesson_id,word_id,source_record_id,review_status,reviewed_by,reviewed_at) VALUES(1,?,?,?,'approved',?,?)").run(lesson,row.word_id,row.word_id,founder.id,now);
  }
  let response=await call(env,'/api/v1/learning/lessons/1',{cookie:student.cookie});assert.equal((await response.json()).lessons[0].word_count,4);
  response=await call(env,'/api/v1/learning/lessons/1/start',{method:'POST',body:{lesson_id:'verified-lesson-1'},cookie:student.cookie,csrf:student.csrf});assert.equal(response.status,200);const attempt=await response.json();
  assert.equal(JSON.stringify(attempt).includes('correct_choice_id'),false);const stored=JSON.parse(env.DB.sqlite.prepare('SELECT questions_json FROM course_lesson_attempts WHERE id=?').get(attempt.attempt_id).questions_json);
  const oneWrong=stored.map((q,index)=>({question_id:q.id,choice_id:index===0?q.options.find(option=>option.id!==q.correct_choice_id).id:q.correct_choice_id}));
  response=await call(env,'/api/v1/learning/lessons/1/submit',{method:'POST',body:{attempt_id:attempt.attempt_id,answers:oneWrong},cookie:student.cookie,csrf:student.csrf});assert.equal((await response.json()).result.lesson_completed,false);
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM course_lesson_completions').get().n,0);
  response=await call(env,'/api/v1/learning/lessons/1/start',{method:'POST',body:{lesson_id:'verified-lesson-1'},cookie:student.cookie,csrf:student.csrf});const next=await response.json();const correct=JSON.parse(env.DB.sqlite.prepare('SELECT questions_json FROM course_lesson_attempts WHERE id=?').get(next.attempt_id).questions_json).map(q=>({question_id:q.id,choice_id:q.correct_choice_id}));
  response=await call(env,'/api/v1/learning/lessons/1/submit',{method:'POST',body:{attempt_id:next.attempt_id,answers:correct},cookie:student.cookie,csrf:student.csrf});assert.equal((await response.json()).result.lesson_completed,true);
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM course_lesson_completions WHERE evidence_id IS NOT NULL').get().n,1);
  assert.equal((await call(env,'/api/v1/learning/lessons/1/submit',{method:'POST',body:{attempt_id:next.attempt_id,answers:correct},cookie:student.cookie,csrf:student.csrf})).status,409);
  env.DB.sqlite.close();
});

test('Founder-only evidence-rule approval is explicit, CSRF protected, versioned, and audited',async()=>{
  const env=makeEnv();env.DB.migrate();const founder=await admin(env),manager=await admin(env,'evidence-manager','Admin');
  assert.equal((await call(env,'/api/v1/admin/course-evidence-rules',{cookie:manager.cookie})).status,403);
  assert.equal((await call(env,'/api/v1/admin/course-evidence-rules',{cookie:founder.cookie})).status,200);
  const path='/api/v1/admin/course-evidence-rules/1/approve';
  assert.equal((await call(env,path,{method:'POST',body:{confirmation:`APPROVE SOY-INT CERTIFICATION EVIDENCE RULES evidence-v1.0 FOR HSK 1`},cookie:founder.cookie})).status,403);
  assert.equal((await call(env,path,{method:'POST',body:{confirmation:'approve'},cookie:founder.cookie,csrf:founder.csrf})).status,422);
  const response=await approveRules(env,founder);assert.equal(response.status,200);assert.equal((await response.json()).status,'founder_approved');
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM admin_audit_events WHERE event='course_evidence_rules_approved'").get().n,1);
  assert.equal((await approveRules(env,founder)).status,409);env.DB.sqlite.close();
});

test('Course writing endpoint validates practice traces but fails closed for mastery credit and replay',async()=>{
  const env=makeEnv();env.DB.migrate();const rows=seedCurriculum(env),student=await learner(env);env.DB.sqlite.prepare('UPDATE sessions SET expires_at=? WHERE user_id=?').run(now+3*86400,student.id);const hanzi=[...rows[0].hanzi].find(char=>WRITING_REFERENCE[char]?.levels.includes(1));const source=WRITING_ASSETS[hanzi];
  let response=await call(env,'/api/v1/learning/writing/1/start',{method:'POST',body:{hanzi:'私'},cookie:student.cookie,csrf:student.csrf});assert.equal(response.status,404);
  response=await call(env,'/api/v1/learning/writing/1/start',{method:'POST',body:{hanzi},cookie:student.cookie,csrf:student.csrf});assert.equal(response.status,200);const attempt=await response.json();assert.equal(attempt.stroke_count,source.strokes.length);
  const scale=280/1024,yOrigin=320-(20+124*scale),traces=source.medians.map(stroke=>stroke.map(([x,y])=>[20+x*scale,yOrigin-y*scale]));
  const invalid=await call(env,'/api/v1/learning/writing/1/submit',{method:'POST',body:{attempt_id:attempt.attempt_id,stroke_data:{...source,medians:source.medians.map((line,index)=>index===0?line.map(()=>[0,0]):line)},traces},cookie:student.cookie,csrf:student.csrf});assert.equal(invalid.status,422);
  response=await call(env,'/api/v1/learning/writing/1/submit',{method:'POST',body:{attempt_id:attempt.attempt_id,stroke_data:source,traces},cookie:student.cookie,csrf:student.csrf});assert.equal(response.status,200);assert.deepEqual((await response.json()).result,{practice_validated:true,mastery_credit:false,hanzi,stroke_count:source.strokes.length,evidence_rule_status:'pending_founder_approval'});
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM course_writing_mastery WHERE user_id=? AND hanzi=? AND evidence_attempt_id=?').get(student.id,hanzi,attempt.attempt_id).n,0);
  assert.equal((await call(env,'/api/v1/learning/writing/1/submit',{method:'POST',body:{attempt_id:attempt.attempt_id,stroke_data:source,traces},cookie:student.cookie,csrf:student.csrf})).status,409);
  const replayAttempt=await (await call(env,'/api/v1/learning/writing/1/start',{method:'POST',body:{hanzi},cookie:student.cookie,csrf:student.csrf})).json();
  const replay=await call(env,'/api/v1/learning/writing/1/submit',{method:'POST',body:{attempt_id:replayAttempt.attempt_id,stroke_data:source,traces},cookie:student.cookie,csrf:student.csrf});
  assert.equal(replay.status,409);assert.equal((await replay.json()).error,'writing_trace_replayed');
  let jitter;const realDateNow=Date.now;try{
    Date.now=()=>realDateNow()+86400000;
    const jitterAttempt=await (await call(env,'/api/v1/learning/writing/1/start',{method:'POST',body:{hanzi},cookie:student.cookie,csrf:student.csrf})).json();
    const jittered=traces.map(stroke=>stroke.map(([x,y])=>[x+0.5,y+0.5]));
    jitter=await call(env,'/api/v1/learning/writing/1/submit',{method:'POST',body:{attempt_id:jitterAttempt.attempt_id,stroke_data:source,traces:jittered},cookie:student.cookie,csrf:student.csrf});
  }finally{Date.now=realDateNow;}
  assert.equal(jitter.status,200);assert.equal((await jitter.json()).result.mastery_credit,false);
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM course_writing_mastery WHERE user_id=? AND hanzi=?').get(student.id,hanzi).n,0);
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM learning_activity WHERE user_id=? AND source_kind='writing'").get(student.id).n,0);
  const practiceStreak=await learnerStreak(env.DB,student.id,now+86400);assert.equal(practiceStreak.current,0);assert.equal(practiceStreak.last_day,null);
  env.DB.sqlite.close();
});

test('course evidence rejects an oversized streamed JSON body before buffering it',async()=>{
  const env=makeEnv();env.DB.migrate();const student=await learner(env);let cancelled=false;
  const body=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(4001));},cancel(){cancelled=true;}},{highWaterMark:0});
  const req=new Request(`${origin}/api/v1/learning/lessons/1/start`,{method:'POST',headers:{Origin:origin,'Sec-Fetch-Site':'same-origin','CF-Connecting-IP':'203.0.113.44',Cookie:student.cookie,'X-CSRF-Token':student.csrf,'Content-Type':'application/json'},body,duplex:'half'});
  try{const response=await workerFetch(req,env);assert.equal(response.status,413);assert.equal(cancelled,true);assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM course_lesson_attempts').get().n,0);}finally{env.DB.sqlite.close();}
});

test('Writing stroke data is served by the authenticated Worker, is level scoped, private, and rate limited',async()=>{
  const env=makeEnv();env.DB.migrate();const student=await learner(env,'stroke-reader','1');
  const anonymous=await call(env,'/hanzi-data/杯.json');assert.equal(anonymous.status,401);
  const response=await call(env,'/hanzi-data/%E6%9D%AF.json',{cookie:student.cookie});assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('vary'),'Cookie');
  assert.deepEqual(await response.json(),WRITING_ASSETS['杯']);assert.equal(WRITING_ASSETS['杯'].strokes.length,8);
  const advanced=Object.entries(WRITING_REFERENCE).find(([,reference])=>reference.levels.length===1&&reference.levels[0]===4)?.[0];
  assert.ok(advanced);assert.equal((await call(env,`/hanzi-data/${encodeURIComponent(advanced)}.json`,{cookie:student.cookie})).status,404);
  let limited;for(let i=0;i<82;i++)limited=await call(env,`/hanzi-data/%E6%9D%AF.json?request=${i}`,{cookie:student.cookie});
  assert.equal(limited.status,429);env.DB.sqlite.close();
});

test('legacy exam route cannot create new attempts after the four-component policy is active',async()=>{
  const env=makeEnv();env.DB.migrate();seedCurriculum(env);const student=await learner(env);
  const prior=await (await call(env,'/api/v1/me/certification-requirements?level=1',{cookie:student.cookie})).json();assert.equal(prior.certification.eligible,false);assert.equal(prior.certification.evidence_rules_approved,true);
  const response=await call(env,'/api/v1/exams/1/start',{method:'POST',body:{},cookie:student.cookie,csrf:student.csrf});
  assert.equal(response.status,409);assert.equal((await response.json()).error,'examination_format_upgraded');
  assert.equal(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM final_exam_attempts WHERE user_id=?').get(student.id).n,0);
  env.DB.sqlite.close();
});

test('canonical writing allow-list covers only the 1,170 approved HSK 1–4 characters and hashes current assets',async()=>{
  let count=0;const seen=new Set();
  for(let level=1;level<=4;level++){
    const rows=JSON.parse(readFileSync(new URL(`../../../apps/chai/public/curriculum/v1/hsk-${level}.json`,import.meta.url),'utf8')).records;
    for(const row of rows)if(row.verification_status==='founder_approved')for(const char of row.hanzi){if(!/\p{Script=Han}/u.test(char))continue;seen.add(char);assert.ok(WRITING_REFERENCE[char]?.levels.includes(level));}
  }
  for(const [char,reference] of Object.entries(WRITING_REFERENCE)){
    const source=WRITING_ASSETS[char];
    const canonical=JSON.stringify({strokes:source.strokes,medians:source.medians,radStrokes:Array.isArray(source.radStrokes)?source.radStrokes:[]});
    const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical))).toString('hex');assert.equal(hash,reference.sha256);assert.equal(reference.stroke_count,source.strokes.length);count++;
  }
  assert.equal(count,1170);assert.equal(seen.size,count);
});
