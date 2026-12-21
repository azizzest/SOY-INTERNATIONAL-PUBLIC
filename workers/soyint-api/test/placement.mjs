import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { digest, fetch as workerFetch } from '../src/index.js';
import { createPlacementQuestions, gradePlacementQuestions, recommendedLevel, validatedQuestionWords } from '../src/placement.js';

class Statement {
  constructor(db, sql, values = []) { this.db=db; this.sql=sql; this.values=values; }
  bind(...values) { this.values=values; return this; }
  first() { return this.db.sqlite.prepare(this.sql).get(...this.values)||null; }
  all() { return {results:this.db.sqlite.prepare(this.sql).all(...this.values)}; }
  run() {
    if (/\bRETURNING\b/i.test(this.sql)) { const results=this.db.sqlite.prepare(this.sql).all(...this.values); return {results,meta:{changes:results.length}}; }
    const result=this.db.sqlite.prepare(this.sql).run(...this.values); return {meta:{changes:Number(result.changes)}};
  }
}
class TestD1 {
  constructor() { this.sqlite=new DatabaseSync(':memory:'); }
  prepare(sql) { return new Statement(this,sql); }
  batch(statements) {
    this.sqlite.exec('BEGIN');
    try { const result=statements.map(statement=>statement.run());this.sqlite.exec('COMMIT');return result; }
    catch(error) { this.sqlite.exec('ROLLBACK');throw error; }
  }
  migrate() {
    for(const file of ['0001_initial.sql','0002_admin_auth.sql','0003_admin_management.sql','0004_private_curriculum.sql','0005_admin_private_documents.sql','0006_university_catalog.sql','0007_university_public_filters.sql','0008_university_admissions_costs.sql','0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql','0011_learner_onboarding_placement.sql','0012_course_certificates.sql','0013_official_certification_standard.sql']) this.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));
  }
}
const origin='https://soyint.test', now=Math.floor(Date.now()/1000);
const env=()=>({DB:new TestD1(),WEB_ORIGIN:origin,API_ORIGIN:origin,REGISTRATION_ENABLED:'false',LEGAL_APPROVED:'false',RATE_LIMIT_SECRET:'isolated-placement-test-secret',PASSWORD_ITERATIONS:'1000'});
function request(path,{method='GET',body,cookie='',csrf='',ip='203.0.113.42'}={}) {
  return new Request(`${origin}${path}`,{method,headers:{Origin:origin,'Sec-Fetch-Site':'same-origin','CF-Connecting-IP':ip,...(body===undefined?{}:{'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
async function learner(bindings,{id='placement-learner',level='2',verified=true}={}) {
  const token=`session-${id}`,at=now;
  bindings.DB.sqlite.prepare("INSERT INTO users(id,email,password_hash,password_salt,hsk_level,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(id,`${id}@example.invalid`,'hash','salt',level,verified?at:null,at,at);
  bindings.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(token),id,`csrf-${id}`,at+3600,at,at);
  bindings.DB.sqlite.prepare("INSERT INTO learner_onboarding(user_id,status,created_at,updated_at) VALUES(?,'pending',?,?)").run(id,at,at);
  return {id,token,cookie:`soyint_session=${token}`,csrf:`csrf-${id}`};
}
function seedApprovedLevelTwo(db) {
  const rows=JSON.parse(readFileSync(new URL('../../../apps/chai/public/curriculum/v1/hsk-2.json',import.meta.url),'utf8')).records;
  for(const [ordinal,row] of rows.entries())db.sqlite.prepare('INSERT INTO curriculum_words(level,ordinal,word_id,payload_json) VALUES(?,?,?,?)').run('2',ordinal,row.word_id,JSON.stringify(row));
  return rows.length;
}
const call=(bindings,path,options)=>workerFetch(request(path,options),bindings);

test('question bank uses approved curriculum only, randomizes choices, and never returns answer keys',async()=>{
  const bindings=env();bindings.DB.migrate();const count=seedApprovedLevelTwo(bindings.DB);
  const rows=bindings.DB.sqlite.prepare("SELECT payload_json FROM curriculum_words WHERE level='2' ORDER BY ordinal").all();
  const payloads=rows.map(row=>JSON.parse(row.payload_json)),approved=validatedQuestionWords(rows,2);assert.ok(approved.length>=23);assert.ok(count>23);
  const one=createPlacementQuestions(rows,2),two=createPlacementQuestions(rows,2);assert.equal(one.length,20);assert.equal(two.length,20);
  assert.equal(new Set(one.map(item=>item.word_id)).size,20);assert.equal(new Set(one.map(item=>item.id)).size,20);
  for(const question of one){assert.equal(question.options.length,4);assert.equal(new Set(question.options.map(option=>option.id)).size,4);assert.equal(question.options.filter(option=>option.id===question.correct_choice_id).length,1);}
  const unapproved=[{word_id:'PRIVATE',level:'2',hanzi:'私',pinyin:'sī',verification_status:'pending_review'},...payloads.filter(row=>['founder_approved','human_approved','verified','approved'].includes(row.verification_status)).slice(0,22)];
  assert.equal(validatedQuestionWords(unapproved,2).length,22);assert.equal(createPlacementQuestions(unapproved,2),null);
  assert.equal(createPlacementQuestions(rows,5),null);
  for(const level of '1234'){
    const curriculum=JSON.parse(readFileSync(new URL(`../../../apps/chai/public/curriculum/v1/hsk-${level}.json`,import.meta.url),'utf8')).records;
    const questionSet=createPlacementQuestions(curriculum,level);assert.equal(questionSet.length,20,`HSK ${level}`);
  }
  bindings.DB.sqlite.close();
});

test('registration creates one pending onboarding record and verified login reports it as required',async()=>{
  const bindings=env();bindings.DB.migrate();const emailRequests=[],originalFetch=globalThis.fetch;
  bindings.REGISTRATION_ENABLED='true';bindings.LEGAL_APPROVED='true';bindings.TERMS_VERSION='terms-v1';bindings.PRIVACY_VERSION='privacy-v1';bindings.PUBLIC_ORIGIN=origin;bindings.EMAIL_PROVIDER='resend';bindings.RESEND_API_KEY='test-only';bindings.EMAIL_FROM='SOY.INT <no-reply@soyint.test>';
  globalThis.fetch=async(_url,options)=>{emailRequests.push(JSON.parse(options.body));return Response.json({id:'mock-message'});};
  try{
    const registration=await call(bindings,'/api/v1/auth/register',{method:'POST',body:{email:'new@example.invalid',password:'A secure test passphrase 123',ageConfirmed:true,termsAccepted:true,privacyAcknowledged:true,termsVersion:'terms-v1',privacyVersion:'privacy-v1'},ip:'203.0.113.80'});
    assert.equal(registration.status,201);assert.equal(emailRequests.length,1);
    const created=bindings.DB.sqlite.prepare('SELECT id FROM users WHERE email=?').get('new@example.invalid');
    assert.equal(bindings.DB.sqlite.prepare('SELECT status FROM learner_onboarding WHERE user_id=?').get(created.id).status,'pending');
    const token=new URLSearchParams(new URL(emailRequests[0].text.match(/https:\/\/[^\s]+/)[0]).hash.split('?')[1]).get('token');
    assert.equal((await call(bindings,`/api/v1/auth/verify?token=${token}`)).status,405);
    assert.equal((await call(bindings,'/api/v1/auth/verify',{method:'POST',body:{token},ip:'203.0.113.82'})).status,200);
    const login=await call(bindings,'/api/v1/auth/login',{method:'POST',body:{email:'new@example.invalid',password:'A secure test passphrase 123'},ip:'203.0.113.81'});
    assert.equal(login.status,200);assert.equal((await login.json()).onboarding_required,true);
    const cookie=login.headers.get('set-cookie').split(';')[0];
    const profile=await call(bindings,'/api/v1/me',{cookie});assert.equal((await profile.json()).onboarding.required,true);
  }finally{globalThis.fetch=originalFetch;bindings.DB.sqlite.close();}
});

test('onboarding is authenticated, CSRF-protected, one-time and beginner skip preserves progress',async()=>{
  const bindings=env();bindings.DB.migrate();const beginner=await learner(bindings,{id:'beginner',level:'1'}),other=await learner(bindings,{id:'other',level:'3'});
  bindings.DB.sqlite.prepare("INSERT INTO progress(user_id,item_id,mode,payload_json,revision,updated_at) VALUES(?,?,?,?,?,?)").run(beginner.id,'WORD-KEEP','reading','{"learned":true}',4,123);
  assert.equal((await call(bindings,'/api/v1/onboarding')).status,401);
  assert.equal((await call(bindings,'/api/v1/onboarding',{cookie:beginner.cookie})).status,200);
  let response=await call(bindings,'/api/v1/onboarding/proficiency',{method:'POST',cookie:beginner.cookie,body:{proficiency:'beginner'}});assert.equal(response.status,403);
  response=await call(bindings,'/api/v1/onboarding/proficiency',{method:'POST',cookie:beginner.cookie,csrf:beginner.csrf,body:{proficiency:'beginner'}});assert.equal(response.status,200);
  const result=(await response.json()).onboarding;assert.equal(result.test_skipped,true);assert.equal(result.selected_level,1);
  assert.equal(bindings.DB.sqlite.prepare('SELECT status,test_skipped FROM learner_onboarding WHERE user_id=?').get(beginner.id).status,'completed');
  assert.equal(bindings.DB.sqlite.prepare('SELECT hsk_level FROM users WHERE id=?').get(beginner.id).hsk_level,'1');
  assert.deepEqual({...bindings.DB.sqlite.prepare('SELECT item_id,payload_json,revision,updated_at FROM progress WHERE user_id=?').get(beginner.id)},{item_id:'WORD-KEEP',payload_json:'{"learned":true}',revision:4,updated_at:123});
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM placement_attempts WHERE user_id=?').get(beginner.id).n,0);
  response=await call(bindings,'/api/v1/onboarding/proficiency',{method:'POST',cookie:beginner.cookie,csrf:beginner.csrf,body:{proficiency:'hsk2'}});assert.equal(response.status,409);
  const own=(await (await call(bindings,'/api/v1/onboarding',{cookie:other.cookie})).json()).onboarding;assert.equal(own.status,'pending');assert.equal(own.result,null);
  const unverified=await learner(bindings,{id:'unverified',verified:false});
  response=await call(bindings,'/api/v1/onboarding',{cookie:unverified.cookie});assert.equal(response.status,403);
  bindings.DB.sqlite.close();
});

test('random placement is private, server-graded, strict above 80%, resumable, and allows staying at current level',async()=>{
  const bindings=env();bindings.DB.migrate();const account=await learner(bindings);seedApprovedLevelTwo(bindings.DB);
  let response=await call(bindings,'/api/v1/onboarding/proficiency',{method:'POST',cookie:account.cookie,csrf:account.csrf,body:{proficiency:'hsk2'}});assert.equal(response.status,200);
  response=await call(bindings,'/api/v1/placement/start',{method:'POST',cookie:account.cookie,csrf:account.csrf,body:{}});assert.equal(response.status,200);const testStart=await response.json();
  assert.equal(testStart.questions.length,20);assert.equal(JSON.stringify(testStart).includes('correct_choice_id'),false);assert.equal(JSON.stringify(testStart).includes('word_id'),false);
  const attemptRow=bindings.DB.sqlite.prepare('SELECT questions_json FROM placement_attempts WHERE id=?').get(testStart.attempt_id),privateQuestions=JSON.parse(attemptRow.questions_json);
  const resumed=await call(bindings,'/api/v1/placement/start',{method:'POST',cookie:account.cookie,csrf:account.csrf,body:{}});assert.equal(resumed.status,200);const resumeBody=await resumed.json();assert.equal(resumeBody.attempt_id,testStart.attempt_id);assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM placement_attempts WHERE user_id=?').get(account.id).n,1);
  const answers=testStart.questions.map((question,index)=>{const correct=privateQuestions.find(item=>item.id===question.id).correct_choice_id;const wrong=question.options.find(option=>option.id!==correct).id;return {question_id:question.id,choice_id:index<16?correct:wrong};});
  response=await call(bindings,'/api/v1/placement/submit',{method:'POST',cookie:account.cookie,csrf:account.csrf,body:{attempt_id:testStart.attempt_id,answers}});assert.equal(response.status,200);const graded=(await response.json()).result;
  assert.equal(graded.correct,16);assert.equal(graded.percent,80);assert.equal(graded.strictly_above_80,false);assert.equal(graded.recommended_level,2);
  assert.equal((await call(bindings,`/api/v1/onboarding`,{cookie:account.cookie})).status,200);
  const state=(await (await call(bindings,'/api/v1/onboarding',{cookie:account.cookie})).json()).onboarding;assert.equal(state.result.correct,16);assert.equal(JSON.stringify(state).includes('correct_choice_id'),false);
  response=await call(bindings,'/api/v1/placement/submit',{method:'POST',cookie:account.cookie,csrf:account.csrf,body:{attempt_id:testStart.attempt_id,answers}});assert.equal(response.status,409);
  assert.equal((await call(bindings,'/api/v1/onboarding/level',{method:'POST',cookie:account.cookie,csrf:account.csrf,body:{level:3}})).status,422);
  response=await call(bindings,'/api/v1/onboarding/level',{method:'POST',cookie:account.cookie,csrf:account.csrf,body:{level:2}});assert.equal(response.status,200);
  assert.equal(bindings.DB.sqlite.prepare('SELECT hsk_level FROM users WHERE id=?').get(account.id).hsk_level,'2');
  assert.equal(bindings.DB.sqlite.prepare('SELECT status,selected_level FROM learner_onboarding WHERE user_id=?').get(account.id).status,'completed');
  bindings.DB.sqlite.close();
});

test('recommendation requires strictly more than 80 percent and never promotes beyond available HSK 1–4',()=>{
  assert.equal(recommendedLevel(2,{correct:16,total:20}),2);
  assert.equal(recommendedLevel(2,{correct:17,total:20}),3);
  assert.equal(recommendedLevel(4,{correct:20,total:20}),4);
  assert.equal(recommendedLevel(0,{correct:20,total:20}),null);
  assert.equal(gradePlacementQuestions([{id:'q',correct_choice_id:'a',options:[{id:'a'},{id:'b'}]}],[{question_id:'q',choice_id:'b'}]).correct,0);
  assert.equal(gradePlacementQuestions([{id:'q',correct_choice_id:'a',options:[{id:'a'}]}],[{question_id:'q',choice_id:'invalid'}]),null);
});

test('additive migration leaves existing users and learning progress intact without pretending they skipped a test',()=>{
  const db=new DatabaseSync(':memory:');
  for(const file of ['0001_initial.sql','0002_admin_auth.sql','0003_admin_management.sql','0004_private_curriculum.sql','0005_admin_private_documents.sql','0006_university_catalog.sql','0007_university_public_filters.sql','0008_university_admissions_costs.sql','0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql'])db.exec(readFileSync(resolve('migrations',file),'utf8'));
  db.prepare("INSERT INTO users(id,email,password_hash,password_salt,hsk_level,created_at,updated_at) VALUES('existing','existing@example.invalid','hash','salt','3',10,20)").run();
  db.prepare("INSERT INTO progress(user_id,item_id,mode,payload_json,revision,updated_at) VALUES('existing','WORD-OLD','reading','{}',7,19)").run();
  db.exec(readFileSync(resolve('migrations','0011_learner_onboarding_placement.sql'),'utf8'));
  assert.deepEqual({...db.prepare('SELECT status,current_level,selected_level,test_skipped FROM learner_onboarding WHERE user_id=?').get('existing')},{status:'completed',current_level:3,selected_level:3,test_skipped:0});
  assert.equal(db.prepare('SELECT revision FROM progress WHERE user_id=?').get('existing').revision,7);
  db.close();
});
