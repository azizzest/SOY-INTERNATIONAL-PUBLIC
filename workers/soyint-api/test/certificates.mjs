import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { digest, fetch as workerFetch } from '../src/index.js';
import { adminDigest } from '../src/admin.js';
import { createPlacementQuestions, gradePlacementQuestions, publicPlacementQuestions } from '../src/placement.js';
import { CERTIFICATION_POLICY_VERSION, CERTIFICATION_STANDARD, evaluateCertificationRequirements, issueFourComponentCertificate } from '../src/courses.js';

class Statement {
  constructor(db,sql,values=[]){this.db=db;this.sql=sql;this.values=values;}
  bind(...values){this.values=values;return this;}
  first(){return this.db.sqlite.prepare(this.sql).get(...this.values)||null;}
  all(){return{results:this.db.sqlite.prepare(this.sql).all(...this.values)};}
  run(){if(/\bRETURNING\b/i.test(this.sql)){const results=this.db.sqlite.prepare(this.sql).all(...this.values);return{results,meta:{changes:results.length}};}const result=this.db.sqlite.prepare(this.sql).run(...this.values);return{meta:{changes:Number(result.changes)}};}
}
class TestD1 {
  constructor(){this.sqlite=new DatabaseSync(':memory:');this.sqlite.exec('PRAGMA foreign_keys=ON');}
  prepare(sql){return new Statement(this,sql);}
  batch(statements){this.sqlite.exec('BEGIN');try{const results=statements.map(statement=>statement.run());this.sqlite.exec('COMMIT');return results;}catch(error){this.sqlite.exec('ROLLBACK');throw error;}}
  migrate(v2=true){for(const file of ['0001_initial.sql','0002_admin_auth.sql','0003_admin_management.sql','0004_private_curriculum.sql','0005_admin_private_documents.sql','0006_university_catalog.sql','0007_university_public_filters.sql','0008_university_admissions_costs.sql','0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql','0011_learner_onboarding_placement.sql','0012_course_certificates.sql','0013_official_certification_standard.sql','0014_server_verified_course_evidence.sql'])this.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));if(v2){for(const file of ['0015_certification_policy_v2.sql','0016_learning_social.sql','0017_four_component_examinations.sql','0018_four_component_exam_policy.sql'])this.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));}}
}
const origin='https://soyint.test',now=Math.floor(Date.now()/1000);
const env=()=>({DB:new TestD1(),WEB_ORIGIN:origin,ADMIN_ORIGIN:'https://admin.soyint.test',RATE_LIMIT_SECRET:'isolated-certificate-test-secret',REGISTRATION_ENABLED:'false',LEGAL_APPROVED:'false',ADMIN_MFA_ENCRYPTION_KEY:'a'.repeat(64)});
function req(path,method='GET',body,headers={}){return new Request(`${origin}${path}`,{method,headers:{Origin:origin,'Sec-Fetch-Site':'same-origin',...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function learner(bindings,id='certificate-learner'){
  const token=`learner-session-${id}`,csrf=`learner-csrf-${id}`;
  bindings.DB.sqlite.prepare("INSERT INTO users(id,email,password_hash,password_salt,display_name,language,hsk_level,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,'en','1',?,?,?)").run(id,`${id}@example.invalid`,'hash','salt','Learner Example',now,now,now);
  bindings.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(token),id,csrf,now+3600,now,now);
  bindings.DB.sqlite.prepare("INSERT INTO learner_onboarding(user_id,status,current_level,selected_level,created_at,updated_at,completed_at) VALUES(?,'completed',1,1,?,?,?)").run(id,now,now,now);
  return{id,cookie:`soyint_session=${token}`,csrf};
}
async function admin(bindings,id='founder',role='Founder'){
  const token=`admin-session-${id}`,csrf=`admin-csrf-${id}`;
  bindings.DB.sqlite.prepare("INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,mfa_enabled,last_totp_counter,active,created_at,updated_at) VALUES(?,?,?,?,?,'cipher',1,-1,1,?,?)").run(id,`${id}@example.invalid`,'hash','salt',role,now,now);
  bindings.DB.sqlite.prepare('INSERT INTO admin_sessions(session_hash,admin_id,csrf_token,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await adminDigest(token),id,csrf,now,now+3600,now);
  return{id,cookie:`soyint_admin=${token}`,csrf};
}
function seedCurriculum(db){const rows=JSON.parse(readFileSync(new URL('../../../apps/chai/public/curriculum/v1/hsk-1.json',import.meta.url),'utf8')).records;for(const [ordinal,row] of rows.entries())db.sqlite.prepare('INSERT INTO curriculum_words(level,ordinal,word_id,payload_json) VALUES(?,?,?,?)').run('1',ordinal,row.word_id,JSON.stringify(row));}
function seedServerVerifiedEvidence(db,userId,adminId,at){
  db.sqlite.prepare("UPDATE course_evidence_rule_policies SET status='founder_approved',approved_by_admin_id=?,approved_at=? WHERE level=1").run(adminId,at);
  const words=JSON.parse(readFileSync(new URL('../../../apps/chai/public/curriculum/v1/hsk-1.json',import.meta.url),'utf8')).records;
  const lessonWords=words.slice(0,10);
  for(let index=0;index<10;index++){
    const lesson=`fixture-lesson-${index}`,attempt=`fixture-lesson-attempt-${index}`;
    db.sqlite.prepare('INSERT INTO course_lesson_catalog(level,lesson_id,approved,approved_at) VALUES(1,?,1,?)').run(lesson,at);
    db.sqlite.prepare("INSERT INTO course_lesson_word_mappings(level,lesson_id,word_id,source_record_id,review_status,reviewed_by,reviewed_at) VALUES(1,?,?,?,'approved',?,?)").run(lesson,lessonWords[index].word_id,lessonWords[index].source_record_id||lessonWords[index].word_id,adminId,at);
    db.sqlite.prepare("INSERT INTO course_lesson_attempts(id,user_id,level,lesson_id,rule_version,status,questions_json,result_json,expires_at,created_at,submitted_at) VALUES(?,?,1,?,'evidence-v1.0','submitted','[]',?, ?,?,?)").run(attempt,userId,lesson,JSON.stringify({all_correct:true,correct:1,total:1}),at+1800,at,at);
    db.sqlite.prepare('INSERT INTO course_lesson_completions(user_id,level,lesson_id,completed_at,evidence_id) VALUES(?,1,?,?,?)').run(userId,lesson,at,attempt);
  }
  const mastery=words.slice(0,words.length),mastered=mastery.map((row,index)=>({word_id:row.word_id,question_id:`fixture-q-${index}`})),vocabAttempt='fixture-vocab-attempt';
  db.sqlite.prepare("INSERT INTO course_vocabulary_attempts(id,user_id,level,rule_version,status,questions_json,result_json,expires_at,created_at,submitted_at) VALUES(?, ?,1,'evidence-v1.0','submitted','[]',?,?,?,?)").run(vocabAttempt,userId,JSON.stringify({mastered}),at+1800,at,at);
  for(const item of mastered)db.sqlite.prepare('INSERT INTO course_vocabulary_mastery(user_id,level,word_id,mastered_at,evidence_id,evidence_attempt_id) VALUES(?,1,?,?,?,?)').run(userId,item.word_id,at,`${vocabAttempt}:${item.question_id}`,vocabAttempt);
  const chars=[...new Set(words.flatMap(row=>[...row.hanzi].filter(char=>/\p{Script=Han}/u.test(char))))],writingCount=Math.ceil(chars.length*.8);
  for(const [index,hanzi] of chars.slice(0,writingCount).entries()){
    const attempt=`fixture-writing-${index}`,result=JSON.stringify({verified:[hanzi],stroke_count:1,source_hash:'fixture-hash',rule_version:'evidence-v1.0'});
    db.sqlite.prepare("INSERT INTO course_writing_attempts(id,user_id,level,hanzi,rule_version,source_hash,status,result_json,expires_at,created_at,submitted_at) VALUES(?,?,1,?,'evidence-v1.0','fixture-hash','submitted',?,?,?,?)").run(attempt,userId,hanzi,result,at+1800,at,at);
    db.sqlite.prepare('INSERT INTO course_writing_mastery(user_id,level,hanzi,mastered_at,evidence_id,evidence_attempt_id) VALUES(?,1,?,?,?,?)').run(userId,hanzi,at,attempt,attempt);
  }
}
const call=(bindings,path,{method='GET',body,cookie='',csrf='',ip='203.0.113.20'}={})=>workerFetch(req(path,method,body,{'CF-Connecting-IP':ip,...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{})}),bindings);

test('Founder MFA is required for versioned standard changes; approvals are audited and cannot be removed',async()=>{
  const bindings=env();bindings.DB.migrate(false);const founder=await admin(bindings);const manager=await admin(bindings,'manager','Admin');
  let response=await call(bindings,'/api/v1/admin/course-completion-policies',{cookie:manager.cookie});assert.equal(response.status,403);
  response=await call(bindings,'/api/v1/admin/course-completion-policies',{cookie:founder.cookie});assert.equal(response.status,200);let policies=(await response.json()).policies;assert.deepEqual(policies.map(row=>[row.lesson_completion_percent,row.vocabulary_mastery_percent,row.writing_mastery_percent,row.final_exam_percent,row.policy_version]),[[100,90,80,85,'1.0'],[100,90,80,85,'1.0'],[100,90,80,85,'1.0'],[100,90,80,85,'1.0']]);
  const path='/api/v1/admin/course-completion-policies/1',body={lesson_completion_percent:100,vocabulary_mastery_percent:90,writing_mastery_percent:80,final_exam_percent:85,policy_version:'1.1',confirmation:'UPDATE HSK 1 CERTIFICATION STANDARD TO VERSION 1.1'};
  assert.equal((await call(bindings,path,{method:'PUT',body,cookie:founder.cookie})).status,403);
  assert.equal((await call(bindings,path,{method:'PUT',body:{...body,confirmation:'approve'},cookie:founder.cookie,csrf:founder.csrf})).status,422);
  response=await call(bindings,path,{method:'PUT',body,cookie:founder.cookie,csrf:founder.csrf});assert.equal(response.status,200);assert.equal((await response.json()).policy_version,'1.1');
  const saved=bindings.DB.sqlite.prepare('SELECT approved_by_admin_id,policy_version,final_exam_percent FROM course_certification_policies WHERE level=1').get();assert.equal(saved.approved_by_admin_id,founder.id);assert.equal(saved.policy_version,'1.1');assert.equal(saved.final_exam_percent,85);
  assert.equal(bindings.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM admin_audit_events WHERE event='course_certification_policy_updated'").get().n,1);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM course_certification_policy_history WHERE level=1').get().n,2);
  response=await call(bindings,path,{method:'DELETE',body:{confirmation:'REMOVE HSK 1 COURSE COMPLETION THRESHOLD'},cookie:founder.cookie,csrf:founder.csrf});assert.equal(response.status,409);assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM course_certification_policies').get().n,4);
  bindings.DB.sqlite.close();
});

test('v3 boundaries require 100 percent verified vocabulary and 90 percent final exam, independently of lessons and Writing',()=>{
  assert.equal(CERTIFICATION_POLICY_VERSION,'3.0');
  for(let level=1;level<=4;level++){
    const exact={vocabulary:{completed:1000,total:1000},exam:{score:36,total:40}};
    assert.equal(evaluateCertificationRequirements(exact).eligible,true);
    assert.equal(evaluateCertificationRequirements({...exact,vocabulary:{completed:999,total:1000}}).eligible,false);
    assert.equal(evaluateCertificationRequirements({...exact,exam:{score:35,total:40}}).eligible,false);
    assert.equal(evaluateCertificationRequirements({...exact,vocabulary:{completed:0,total:0}}).eligible,false);
    assert.equal(evaluateCertificationRequirements({exam:exact.exam}).eligible,false);
    assert.deepEqual(Object.keys(evaluateCertificationRequirements(exact).requirements),['vocabulary_mastery','final_exam']);
  }
});

test('additive certification-standard migration preserves learner progress and seeds Founder-approved version 1.0',()=>{
  const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
  const migrations=['0001_initial.sql','0002_admin_auth.sql','0003_admin_management.sql','0004_private_curriculum.sql','0005_admin_private_documents.sql','0006_university_catalog.sql','0007_university_public_filters.sql','0008_university_admissions_costs.sql','0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql','0011_learner_onboarding_placement.sql'];
  for(const file of migrations)db.exec(readFileSync(resolve('migrations',file),'utf8'));
  db.prepare("INSERT INTO users(id,email,password_hash,password_salt,display_name,language,hsk_level,created_at,updated_at) VALUES('legacy','legacy@example.invalid','hash','salt','Legacy Learner','en','2',?,?)").run(now,now);
  db.prepare("INSERT INTO progress(user_id,item_id,mode,payload_json,revision,updated_at) VALUES('legacy','word-1','reading','{\"learned\":true}',3,?)").run(now);
  const migration=readFileSync(resolve('migrations','0012_course_certificates.sql'),'utf8');
  assert.doesNotMatch(migration,/\b(?:DROP|ALTER|DELETE FROM)\b/i);
  db.exec(migration);
  const standardMigration=readFileSync(resolve('migrations','0013_official_certification_standard.sql'),'utf8');assert.doesNotMatch(standardMigration,/\b(?:DROP|DELETE FROM)\b/i);db.exec(standardMigration);
  const evidenceMigration=readFileSync(resolve('migrations','0014_server_verified_course_evidence.sql'),'utf8');assert.doesNotMatch(evidenceMigration,/\b(?:DROP|DELETE FROM|UPDATE\s+users|UPDATE\s+progress)\b/i);db.exec(evidenceMigration);
  assert.equal(db.prepare('SELECT display_name FROM users WHERE id=?').get('legacy').display_name,'Legacy Learner');
  assert.equal(db.prepare('SELECT revision,payload_json FROM progress WHERE user_id=? AND item_id=?').get('legacy','word-1').revision,3);
  assert.deepEqual(db.prepare('SELECT level,threshold_percent FROM course_completion_policies').all(),[]);
  assert.deepEqual(db.prepare('SELECT level,lesson_completion_percent,vocabulary_mastery_percent,writing_mastery_percent,final_exam_percent,policy_version FROM course_certification_policies ORDER BY level').all().map(row=>Object.values(row)),[1,2,3,4].map(level=>[level,100,90,80,85,'1.0']));
  for(const table of ['final_exam_attempts','course_completions','learner_certificates','certificate_events','course_lesson_word_mappings','course_lesson_attempts','course_vocabulary_attempts','course_writing_attempts','course_evidence_rule_policies'])assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table)?.name,table);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM course_evidence_rule_policies WHERE status=\'pending_founder_approval\'').get().n,4);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  db.close();
});

test('final exam questions can be built from approved records across HSK 1–4 only',()=>{
  for(let level=1;level<=4;level++){
    const records=JSON.parse(readFileSync(new URL(`../../../apps/chai/public/curriculum/v1/hsk-${level}.json`,import.meta.url),'utf8')).records;
    const questions=createPlacementQuestions(records,level,40);assert.equal(questions?.length,40,`HSK ${level}`);
    assert.equal(questions.every(question=>question.pinyin&&question.word_id&&question.correct_choice_id&&question.options.some(option=>option.id===question.correct_choice_id)),true);
    const publicQuestions=publicPlacementQuestions(questions,'en');assert.equal(publicQuestions.length,40);assert.equal(JSON.stringify(publicQuestions).includes('correct_choice_id'),false);assert.equal(JSON.stringify(publicQuestions).includes('word_id'),false);
    assert.equal(gradePlacementQuestions(questions,publicQuestions.map(question=>({question_id:question.id,choice_id:question.options[0].id})) )?.total,40);
  }
  assert.equal(createPlacementQuestions([{level:'5',verification_status:'approved',word_id:'private',hanzi:'私',pinyin:'sī'}],5,1),null);
});

test('legacy final exam entry point refuses new attempts under the four-component policy',async()=>{
  const bindings=env();bindings.DB.migrate();const student=await learner(bindings);
  assert.equal((await call(bindings,'/api/v1/exams/1/start',{method:'POST',body:{}})).status,401);
  assert.equal((await call(bindings,'/api/v1/exams/1/start',{method:'POST',body:{},cookie:student.cookie})).status,403);
  const response=await call(bindings,'/api/v1/exams/1/start',{method:'POST',body:{},cookie:student.cookie,csrf:student.csrf});
  assert.equal(response.status,409);assert.equal((await response.json()).error,'examination_format_upgraded');
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM final_exam_attempts WHERE user_id=?').get(student.id).n,0);
  assert.equal(bindings.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM four_component_exam_attempts WHERE user_id=?').get(student.id).n,0);
  const readiness=await (await call(bindings,'/api/v1/me/certification-requirements?level=1',{cookie:student.cookie})).json();
  assert.equal(readiness.certification.policy_version,'3.0');assert.equal(readiness.certification.policy.final_exam_percent,90);assert.equal(readiness.certification.requirements.vocabulary_mastery.met,false);
  bindings.DB.sqlite.close();
});

test('roadmap and certificates are private; public verification minimizes data; Founder revocation is audited',async()=>{
  const bindings=env();bindings.DB.migrate();const student=await learner(bindings),other=await learner(bindings,'other-student'),founder=await admin(bindings),manager=await admin(bindings,'manager','Admin');
  const completionId='completion-1',attemptId='attempt-1',certificateId='certificate-1',verification='SOY-CERT-'+ 'A'.repeat(43);
  bindings.DB.sqlite.prepare("INSERT INTO final_exam_attempts(id,user_id,level,bank_version,status,questions_json,score,total,threshold_percent,passed,expires_at,created_at,submitted_at) VALUES(?, ?,1,'fixture','submitted','[]',40,40,75,1,?,?,?)").run(attemptId,student.id,now,now,now);
  bindings.DB.sqlite.prepare('INSERT INTO course_completions(id,user_id,level,final_exam_attempt_id,score,total,threshold_percent,completed_at) VALUES(?,?,1,?,40,40,75,?)').run(completionId,student.id,attemptId,now);
  bindings.DB.sqlite.prepare("INSERT INTO learner_certificates(id,verification_id,user_id,course_completion_id,level,issued_at,status,template_version) VALUES(?,?,?, ?,1,?,'issued','fixture')").run(certificateId,verification,student.id,completionId,now);
  let response=await call(bindings,'/api/v1/me/roadmap',{cookie:student.cookie});assert.equal(response.status,200);const roadmap=(await response.json()).roadmap;assert.equal(roadmap.levels.find(row=>row.level===1).status,'completed');assert.equal(roadmap.current_level,1);
  response=await call(bindings,'/api/v1/me/certificates',{cookie:student.cookie});assert.equal(response.status,200);assert.equal((await response.json()).certificates[0].verification_id,verification);
  assert.equal((await call(bindings,`/api/v1/me/certificates/${verification}`,{cookie:other.cookie})).status,404);
  response=await call(bindings,`/api/v1/public/certificates/${verification}`);assert.equal(response.status,200);let publicRecord=await response.json();assert.equal(publicRecord.certificate.course_level,1);for(const privateKey of ['Learner Example','certificate-learner@example.invalid',student.id,'display_name','email'])assert.equal(JSON.stringify(publicRecord).includes(privateKey),false);
  response=await call(bindings,'/api/v1/admin/certificates',{cookie:manager.cookie});assert.equal(response.status,200);assert.equal((await response.json()).certificates[0].display_name,'Learner Example');assert.equal(JSON.stringify(await (await call(bindings,'/api/v1/admin/certificates',{cookie:manager.cookie})).json()).includes('example.invalid'),false);
  const revokePath=`/api/v1/admin/certificates/${verification}/revoke`;
  assert.equal((await call(bindings,revokePath,{method:'POST',body:{reason:'authorized correction',confirmation:`REVOKE ${verification}`},cookie:manager.cookie,csrf:manager.csrf})).status,403);
  assert.equal((await call(bindings,revokePath,{method:'POST',body:{reason:'authorized correction',confirmation:`REVOKE ${verification}`},cookie:founder.cookie})).status,403);
  assert.equal((await call(bindings,revokePath,{method:'POST',body:{reason:'short',confirmation:`REVOKE ${verification}`},cookie:founder.cookie,csrf:founder.csrf})).status,422);
  response=await call(bindings,revokePath,{method:'POST',body:{reason:'Verified course record correction',confirmation:`REVOKE ${verification}`},cookie:founder.cookie,csrf:founder.csrf});assert.equal(response.status,200);assert.equal((await response.json()).status,'revoked');
  response=await call(bindings,`/api/v1/public/certificates/${verification}`);publicRecord=await response.json();assert.equal(publicRecord.status,'revoked');assert.equal(publicRecord.certificate.revoked_at>0,true);assert.equal(JSON.stringify(publicRecord).includes('Learner Example'),false);
  assert.equal(bindings.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM certificate_events WHERE event='revoked'").get().n,1);assert.equal(bindings.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM admin_audit_events WHERE event='certificate_revoked'").get().n,1);
  assert.equal((await call(bindings,`/api/v1/me/certificates/${verification}`,{cookie:student.cookie})).status,410);
  let rateResponse;for(let index=0;index<125;index++)rateResponse=await call(bindings,'/api/v1/public/certificates/SOY-CERT-'+ 'B'.repeat(43),{ip:'198.51.100.77'});assert.equal(rateResponse.status,429);
  bindings.DB.sqlite.close();
});

test('policy v3 migration preserves historical learner and award records and records the Founder four-component directive',async()=>{
  const bindings=env();bindings.DB.migrate(false);const db=bindings.DB.sqlite;
  for(const file of ['0015_certification_policy_v2.sql','0016_learning_social.sql','0017_four_component_examinations.sql'])db.exec(readFileSync(resolve('migrations',file),'utf8'));
  seedCurriculum(bindings.DB);const owner=await learner(bindings),founder=await admin(bindings);seedServerVerifiedEvidence(bindings.DB,owner.id,founder.id,now);
  const tables=['users','sessions','course_lesson_completions','course_vocabulary_mastery','course_writing_mastery','learner_certificates'];
  const snapshots=Object.fromEntries(tables.map(name=>[name,JSON.stringify(db.prepare(`SELECT * FROM ${name}`).all())]));
  const before=db.prepare('SELECT COUNT(*) AS n FROM course_certification_policy_history').get().n;
  db.exec(readFileSync(resolve('migrations','0018_four_component_exam_policy.sql'),'utf8'));
  assert.deepEqual(db.prepare('SELECT level,lesson_completion_percent,vocabulary_mastery_percent,writing_mastery_percent,final_exam_percent,policy_version FROM course_certification_policies ORDER BY level').all().map(row=>Object.values(row)),[1,2,3,4].map(level=>[level,0,100,0,90,'3.0']));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM course_certification_policy_history').get().n,before+4);
  for(const name of tables)assert.equal(JSON.stringify(db.prepare(`SELECT * FROM ${name}`).all()),snapshots[name],name+' must be preserved');
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  const pdfUi=readFileSync(new URL('../../../apps/chai/src/features/learning/certificates.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(pdfUi,/createQrMatrix|drawQr\(/);
  bindings.DB.sqlite.close();
});
