import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fetch as api, consumeRateLimit, consumeRateLimitWindow, cleanupStaleRateLimits, cleanupExpiredAuthAndAttempts, sameOrigin } from '../src/index.js';
import { digest } from '../src/index.js';

function database() {
  const db = new DatabaseSync(':memory:');
  for (const file of [
    '0001_initial.sql', '0002_admin_auth.sql', '0003_admin_management.sql',
    '0004_private_curriculum.sql', '0005_admin_private_documents.sql',
    '0006_university_catalog.sql', '0007_university_public_filters.sql',
    '0008_university_admissions_costs.sql', '0009_university_applications_favorites_verification.sql',
    '0010_learner_academic_profiles_outcomes.sql', '0011_learner_onboarding_placement.sql',
    '0012_course_certificates.sql',
    '0013_official_certification_standard.sql', '0032_email_change_tokens.sql'
  ]) db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  const wrap = (sql, args=[]) => ({ bind: (...values) => wrap(sql, values),
    first: async () => db.prepare(sql).get(...args) || null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => /RETURNING hit_count/.test(sql)
      ? { results: db.prepare(sql).all(...args) }
      : { meta: db.prepare(sql).run(...args) } });
  let queue = Promise.resolve();
  const execute = async statements => {
    db.exec('BEGIN'); try { const out=[]; for(const s of statements) out.push(await s.run()); db.exec('COMMIT'); return out; }
    catch(error) { db.exec('ROLLBACK'); throw error; }
  };
  return { raw: db, prepare: wrap, batch: statements => {
    const next=queue.then(()=>execute(statements)); queue=next.catch(()=>{}); return next;
  } };
}

test('stale rate-limit retention deletes at most 100 expired counters and preserves active windows', async () => {
  const DB = database();
  const at = 2_000_000;
  const staleAt = at - (24 * 60 * 60) - 1;
  const insert = DB.raw.prepare('INSERT INTO rate_limits(key,window_start,hit_count) VALUES(?,?,1)');
  for (let i = 0; i < 105; i++) insert.run(`stale-${i}`, staleAt);
  insert.run('active-window', at - 900);

  assert.equal(await cleanupStaleRateLimits(DB, at), 100);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS count FROM rate_limits WHERE window_start=?').get(staleAt).count, 5);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS count FROM rate_limits WHERE key=?').get('active-window').count, 1);
  assert.equal(await cleanupStaleRateLimits(DB, at + 1), 5);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) AS count FROM rate_limits').get().count, 1);
  DB.raw.close();
});

test('bounded authentication and abandoned-attempt cleanup preserves active, submitted, and audit records',async()=>{
  const DB=database(),at=2_000_000,old=at-30*86400-1;
  DB.raw.prepare("INSERT INTO users(id,email,password_hash,password_salt,created_at,updated_at) VALUES('cleanup-user','cleanup@example.invalid','h','s',?,?)").run(at,at);
  DB.raw.exec(`CREATE TABLE review_attempts(id TEXT PRIMARY KEY,status TEXT,questions_json TEXT,expires_at INTEGER);
    CREATE TABLE course_lesson_attempts(id TEXT PRIMARY KEY,status TEXT,questions_json TEXT,expires_at INTEGER);
    CREATE TABLE course_vocabulary_attempts(id TEXT PRIMARY KEY,status TEXT,questions_json TEXT,expires_at INTEGER);
    CREATE TABLE course_writing_attempts(id TEXT PRIMARY KEY,status TEXT,expires_at INTEGER);
    CREATE TABLE slm_final_exams(id TEXT PRIMARY KEY,status TEXT,selected_words_json TEXT,result_json TEXT,created_at INTEGER);
    CREATE TABLE slm_assessment_attempts(id TEXT PRIMARY KEY,status TEXT,result_json TEXT,created_at INTEGER);
    CREATE TABLE slm_learning_sessions(id TEXT PRIMARY KEY,status TEXT,updated_at INTEGER,answers_json TEXT);
    CREATE TABLE slm_writing_attempts(id TEXT PRIMARY KEY,session_id TEXT,input_json TEXT,result_json TEXT,created_at INTEGER);`);
  DB.raw.prepare("INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES('expired-session','cleanup-user','c',?,?,?)").run(at-86401,at-90000,at-90000);
  DB.raw.prepare("INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES('active-session','cleanup-user','c',?,?,?)").run(at+3600,at,at);
  DB.raw.prepare("INSERT INTO action_tokens(token_hash,user_id,kind,expires_at,used_at,created_at) VALUES('old-token','cleanup-user','reset_password',?,NULL,?)").run(at-86401,at-90000);
  DB.raw.prepare("INSERT INTO action_tokens(token_hash,user_id,kind,expires_at,used_at,created_at) VALUES('active-token','cleanup-user','reset_password',?,NULL,?)").run(at+3600,at);
  DB.raw.prepare("INSERT INTO placement_attempts(id,user_id,target_level,bank_version,status,questions_json,expires_at,created_at) VALUES('stale-placement','cleanup-user',1,'fixture','in_progress','[1]',?,?)").run(at-86401,at-90000);
  DB.raw.prepare("INSERT INTO final_exam_attempts(id,user_id,level,bank_version,status,questions_json,expires_at,created_at) VALUES('stale-final-course','cleanup-user',1,'fixture','in_progress','[1]',?,?)").run(at-86401,at-90000);
  for(const [table,extra] of [['review_attempts',`questions_json,expires_at`],['course_lesson_attempts',`questions_json,expires_at`],['course_vocabulary_attempts',`questions_json,expires_at`],['course_writing_attempts',`expires_at`]]){
    const values=extra.includes('questions_json')?`'in_progress','[1]',${at-86401}`:`'in_progress',${at-86401}`;
    DB.raw.exec(`INSERT INTO ${table}(id,status,${extra}) VALUES('stale-${table}',${values})`);
  }
  DB.raw.exec(`INSERT INTO course_lesson_attempts(id,status,questions_json,expires_at) VALUES('submitted-evidence','submitted','[2]',${at-86401});
    INSERT INTO course_lesson_attempts(id,status,questions_json,expires_at) VALUES('active-evidence','in_progress','[3]',${at+3600});`);
  DB.raw.exec(`INSERT INTO slm_final_exams VALUES('stale-final','in_progress','[1]','{"questions":["private snapshot"]}',${at-86401});
    INSERT INTO slm_final_exams VALUES('legacy-expired-final','expired','[2]','{"result":"private"}',${at-86401});
    INSERT INTO slm_assessment_attempts VALUES('stale-assessment','in_progress','{"questions":["private snapshot"]}',${at-86401});
    INSERT INTO slm_assessment_attempts VALUES('legacy-expired-assessment','expired','{"answers":["private snapshot"]}',${at-86401});
    INSERT INTO slm_learning_sessions VALUES('abandoned-session','in_progress',${old},'[{"phase":"complete"}]');
    INSERT INTO slm_learning_sessions VALUES('legacy-abandoned-session','abandoned',${old},'[{"phase":"legacy"}]');
    INSERT INTO slm_learning_sessions VALUES('active-session','in_progress',${at},'[{"phase":"writing"}]');
    INSERT INTO slm_writing_attempts VALUES('abandoned-writing','abandoned-session','{"cells":[[1,2]]}','{"outcome":"passed"}',${old});
    INSERT INTO slm_writing_attempts VALUES('legacy-abandoned-writing','legacy-abandoned-session','{"cells":[[5,6]]}','{"outcome":"failed"}',${old});
    INSERT INTO slm_writing_attempts VALUES('active-writing','active-session','{"cells":[[3,4]]}','{"outcome":"passed"}',${at});
    INSERT INTO audit_events(user_id,event,created_at,metadata_json) VALUES('cleanup-user','historical',1,'{}');`);
  try{
    assert.equal(await cleanupExpiredAuthAndAttempts(DB,at),16);
    assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM sessions WHERE token_hash='expired-session'").get().n,0);
    assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM sessions WHERE token_hash='active-session'").get().n,1);
    assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM action_tokens WHERE token_hash='old-token'").get().n,0);
    assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM action_tokens WHERE token_hash='active-token'").get().n,1);
    for(const table of ['placement_attempts','review_attempts','course_lesson_attempts','course_vocabulary_attempts','course_writing_attempts','final_exam_attempts','slm_final_exams','slm_assessment_attempts'])assert.equal(DB.raw.prepare(`SELECT status FROM ${table} WHERE id LIKE 'stale-%'`).get().status,'expired');
    assert.equal(DB.raw.prepare("SELECT questions_json FROM course_lesson_attempts WHERE id='stale-course_lesson_attempts'").get().questions_json,'[]');
    assert.deepEqual(DB.raw.prepare("SELECT status,questions_json FROM course_lesson_attempts WHERE id IN ('submitted-evidence','active-evidence') ORDER BY id").all().map(row=>({...row})),[
      {status:'in_progress',questions_json:'[3]'},
      {status:'submitted',questions_json:'[2]'}
    ]);
    assert.deepEqual({...DB.raw.prepare("SELECT status,selected_words_json,result_json FROM slm_final_exams WHERE id='stale-final'").get()},{status:'expired',selected_words_json:'[]',result_json:'{}'});
    assert.deepEqual({...DB.raw.prepare("SELECT status,selected_words_json,result_json FROM slm_final_exams WHERE id='legacy-expired-final'").get()},{status:'expired',selected_words_json:'[]',result_json:'{}'});
    const clearedAssessment='{"questions":{"hanzi_translation":[],"pinyin_hanzi":[],"independent_writing":[]},"answers":{"hanzi_translation":{},"pinyin_hanzi":{},"independent_writing":{}}}';
    assert.equal(DB.raw.prepare("SELECT result_json FROM slm_assessment_attempts WHERE id='stale-assessment'").get().result_json,clearedAssessment);
    assert.equal(DB.raw.prepare("SELECT result_json FROM slm_assessment_attempts WHERE id='legacy-expired-assessment'").get().result_json,clearedAssessment);
    assert.deepEqual({...DB.raw.prepare("SELECT status,answers_json FROM slm_learning_sessions WHERE id='abandoned-session'").get()},{status:'abandoned',answers_json:'[]'});
    assert.deepEqual({...DB.raw.prepare("SELECT input_json,result_json FROM slm_writing_attempts WHERE id='abandoned-writing'").get()},{input_json:'{}',result_json:'{"outcome":"passed"}'});
    assert.deepEqual({...DB.raw.prepare("SELECT status,answers_json FROM slm_learning_sessions WHERE id='legacy-abandoned-session'").get()},{status:'abandoned',answers_json:'[]'});
    assert.equal(DB.raw.prepare("SELECT input_json FROM slm_writing_attempts WHERE id='legacy-abandoned-writing'").get().input_json,'{}');
    assert.equal(DB.raw.prepare("SELECT input_json FROM slm_writing_attempts WHERE id='active-writing'").get().input_json,'{"cells":[[3,4]]}');
    assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM audit_events WHERE event='historical'").get().n,1);
  }finally{DB.raw.close();}
});

test('assessment cleanup skips previously scrubbed rows so bounded batches reach unsanitized attempts',async()=>{
  const DB=database(),at=2_000_000;
  DB.raw.exec('CREATE TABLE slm_assessment_attempts(id TEXT PRIMARY KEY,status TEXT,result_json TEXT,created_at INTEGER)');
  const cleared='{"questions":{"hanzi_translation":[],"pinyin_hanzi":[],"independent_writing":[]},"answers":{"hanzi_translation":{},"pinyin_hanzi":{},"independent_writing":{}}}';
  const insert=DB.raw.prepare('INSERT INTO slm_assessment_attempts(id,status,result_json,created_at) VALUES(?,?,?,?)');
  for(let i=0;i<105;i++)insert.run(`already-scrubbed-${i}`,'expired',cleared,at-200000);
  insert.run('later-unscrubbed','in_progress','{"questions":["private"]}',at-100000);
  assert.equal(await cleanupExpiredAuthAndAttempts(DB,at),1);
  assert.equal(DB.raw.prepare("SELECT result_json FROM slm_assessment_attempts WHERE id='later-unscrubbed'").get().result_json,cleared);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM slm_assessment_attempts WHERE status='expired' AND result_json=?").get(cleared).n,106);
  assert.equal(await cleanupExpiredAuthAndAttempts(DB,at),0);
  DB.raw.close();
});

test('bounded cleanup index migration is additive and has an exact rollback',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(`CREATE TABLE rate_limits(window_start INTEGER,key TEXT);
      CREATE TABLE sessions(expires_at INTEGER,token_hash TEXT);
      CREATE TABLE action_tokens(expires_at INTEGER,used_at INTEGER,token_hash TEXT);
      CREATE TABLE placement_attempts(status TEXT,expires_at INTEGER,id TEXT);
      CREATE TABLE review_attempts(status TEXT,expires_at INTEGER,id TEXT);
      CREATE TABLE course_lesson_attempts(status TEXT,expires_at INTEGER,id TEXT);
      CREATE TABLE course_vocabulary_attempts(status TEXT,expires_at INTEGER,id TEXT);
      CREATE TABLE course_writing_attempts(status TEXT,expires_at INTEGER,id TEXT);
      CREATE TABLE final_exam_attempts(status TEXT,expires_at INTEGER,id TEXT);
      CREATE TABLE slm_final_exams(status TEXT,created_at INTEGER,id TEXT);
      CREATE TABLE slm_assessment_attempts(status TEXT,created_at INTEGER,id TEXT);
      CREATE TABLE slm_learning_sessions(status TEXT,updated_at INTEGER,id TEXT);
      CREATE TABLE preserved_records(id TEXT PRIMARY KEY,value TEXT);
      INSERT INTO preserved_records VALUES('one','unchanged');`);
    db.exec(readFileSync(new URL('../migrations/0034_bounded_retention_indexes.sql',import.meta.url),'utf8'));
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='index' AND name LIKE '%cleanup_idx'").get().n,13);
    assert.equal(db.prepare("SELECT value FROM preserved_records WHERE id='one'").get().value,'unchanged');
    db.exec(readFileSync(new URL('../migrations/rollback/0034_bounded_retention_indexes.sql',import.meta.url),'utf8'));
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='index' AND name LIKE '%cleanup_idx'").get().n,0);
  }finally{db.close();}
});

test('authentication lifecycle and two-account isolation on actual SQLite schema', async () => {
  const DB=database(), emails=[], originalFetch=globalThis.fetch;
  globalThis.fetch=async (url, options) => { assert.equal(url,'https://api.resend.com/emails'); emails.push(JSON.parse(options.body)); return Response.json({id:'mock-only'}); };
  const env={DB,REGISTRATION_ENABLED:'true',LEGAL_APPROVED:'true',TERMS_VERSION:'v1',PRIVACY_VERSION:'v1',RATE_LIMIT_SECRET:'isolated-test-only',PASSWORD_ITERATIONS:'100000',WEB_ORIGIN:'https://soyint.org',PUBLIC_ORIGIN:'https://soyint.org',API_ORIGIN:'https://soyint.org',EMAIL_PROVIDER:'resend',RESEND_API_KEY:'mock-only',EMAIL_FROM:'SOY-INT <no-reply@soyint.org>'};
    const call=(path,method='GET',data,cookie='',csrf='',ip='203.0.113.15')=>api(new Request('https://soyint.org/api/v1/'+path,{method,headers:{Origin:'https://soyint.org','CF-Connecting-IP':ip,Cookie:cookie,'X-CSRF-Token':csrf,'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})}),env);
  const password='Private test password 12345';
  const payload=email=>({email,password,ageConfirmed:true,termsAccepted:true,privacyAcknowledged:true,termsVersion:'v1',privacyVersion:'v1'});
  try {
    assert.equal((await call('auth/register','POST',{...payload('a@example.test'),ageConfirmed:false})).status,422);
    const users=[];
    for (const email of ['a@example.test','b@example.test']) {
      assert.equal((await call('auth/register','POST',payload(email))).status,201);
      const url=emails.at(-1).text.match(/https:\/\/[^\s]+/)[0]; assert.equal(new URL(url).origin,'https://soyint.org');
      const token=new URLSearchParams(new URL(url).hash.split('?')[1]).get('token');
      assert.equal((await call('auth/verify?token='+token)).status,405);
      assert.equal(DB.raw.prepare('SELECT verified_at FROM users WHERE email=?').get(email).verified_at,null);
      assert.equal((await call('auth/verify','POST',{token})).status,200);
      assert.equal((await call('auth/verify','POST',{token})).status,400);
      const login=await call('auth/login','POST',{email,password}); assert.equal(login.status,200);
      assert.match(login.headers.get('set-cookie'), /^soyint_session=r\..*Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax/);
      users.push({cookie:login.headers.get('set-cookie').split(';')[0],...(await login.json())});
    }
    const [a,b]=users;
    const remembered = await call('auth/login','POST',{email:'a@example.test',password,rememberMe:true});
    const persistentCookie = remembered.headers.get('set-cookie');
    assert.match(persistentCookie, /^soyint_session=r\./);
    assert.match(persistentCookie, /Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax/);
    const restoredCookie = persistentCookie.split(';')[0];
    const restored = await (await call('me','GET',null,restoredCookie)).json();
    assert.equal(restored.user.id, a.user_id);
    assert.equal(restored.renewal_due,false);
    const hash = await digest(restoredCookie.slice('soyint_session='.length));
    const at = Math.floor(Date.now()/1000);
    DB.raw.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=?').run(at+60,hash);
    assert.equal((await (await call('me','GET',null,restoredCookie)).json()).renewal_due,true);
    assert.equal((await call('auth/renew','POST',null,restoredCookie,'wrong')).status,403);
    const renewed = await call('auth/renew','POST',null,restoredCookie,restored.csrf_token);
    assert.equal((await renewed.json()).renewed,true);
    assert.match(renewed.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
    DB.raw.prepare('UPDATE sessions SET created_at=?,expires_at=? WHERE token_hash=?').run(at-30*86400+120,at+60,hash);
    await call('auth/renew','POST',null,restoredCookie,restored.csrf_token);
    assert.equal(DB.raw.prepare('SELECT expires_at FROM sessions WHERE token_hash=?').get(hash).expires_at,at+120);
    const ordinary = await call('auth/login','POST',{email:'b@example.test',password,rememberMe:false});
    assert.doesNotMatch(ordinary.headers.get('set-cookie'), /Max-Age/);
    DB.raw.exec(`INSERT INTO curriculum_words VALUES
      ('1',0,'WORD-001','{"word_id":"WORD-001"}'),
      ('4',0,'WORD-002','{"word_id":"WORD-002"}')`);
    for (const path of ['curriculum/words?ids=WORD-002', 'curriculum/words?level=4&limit=1']) {
      assert.equal((await call(path)).status,401);
      const response=await call(path,'GET',null,a.cookie);
      assert.equal(response.status,200);
      assert.equal(response.headers.get('cache-control'),'private, no-store');
      assert.deepEqual((await response.json()).records,[{word_id:'WORD-002'}]);
    }
    const profile=await call('me','GET',null,a.cookie);
    assert.equal(profile.headers.get('cache-control'),'private, no-store');
    DB.raw.prepare('UPDATE rate_limits SET hit_count=180 WHERE key=?').run(`curriculum-account:${a.user_id}`);
    assert.equal((await call('curriculum/words?ids=WORD-002','GET',null,a.cookie)).status,429);
    assert.equal((await call('auth/register','POST',payload('a@example.test'))).status,201);
    assert.equal(emails.length,2);
    assert.equal((await call('auth/login','POST',{email:'a@example.test',password:'wrong'})).status,401);
    const records=[{item_id:'WORD-001',mode:'reading',payload:{learned:true},updated_at:100}];
    assert.equal((await call('progress','POST',{records},a.cookie,'wrong')).status,403);
    assert.equal((await call('progress','POST',{records},a.cookie,a.csrf_token)).status,200);
    assert.deepEqual((await (await call('progress','GET',null,b.cookie,b.csrf_token)).json()).records,[]);
    const conflict=await (await call('progress','POST',{records},a.cookie,a.csrf_token)).json(); assert.equal(conflict.conflicts.length,1);
    assert.equal((await call('auth/request-reset','POST',{email:'a@example.test'})).status,200);
    const resetTokenFromLatestEmail=()=>new URLSearchParams(new URL(emails.at(-1).text.match(/https:\/\/[^\s]+/)[0]).hash.split('?')[1]).get('token');
    const token=resetTokenFromLatestEmail();
    assert.equal((await call('auth/request-reset','POST',{email:'a@example.test'})).status,200);
    const secondResetToken=resetTokenFromLatestEmail();
    const reset={token,password:'Changed secure password 123',confirmation:'Changed secure password 123'};
    const raced=await Promise.all([call('auth/reset','POST',reset),call('auth/reset','POST',reset)]);
    assert.deepEqual(raced.map(r=>r.status).sort(),[200,400]);
    assert.equal((await call('auth/reset','POST',reset)).status,400);
    assert.equal((await call('auth/reset','POST',{...reset,token:secondResetToken})).status,400);
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM action_tokens WHERE user_id=? AND kind='reset_password' AND used_at IS NULL").get(a.user_id).n,0);
    assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM action_tokens WHERE user_id=? AND kind='reset_password' AND used_at IS NOT NULL").get(a.user_id).n,2);
    assert.equal((await call('me','GET',null,a.cookie)).status,401);
    assert.equal((await call('me','GET',null,restoredCookie)).status,401);
    const aAgain=await call('auth/login','POST',{email:'a@example.test',password:reset.password});
    const aCookie=aAgain.headers.get('set-cookie').split(';')[0], aLogin=await aAgain.json();
    assert.equal((await call('me/email-change','POST',{current_password:'wrong',new_email:'c@example.test'},aCookie,aLogin.csrf_token)).status,403);
    const dupBody={current_password:reset.password,new_email:'b@example.test'};
    const duplicateChange=await call('me/email-change','POST',dupBody,aCookie,aLogin.csrf_token);
    assert.equal(duplicateChange.status,202);
    assert.deepEqual(await duplicateChange.json(),{ok:true});
    assert.equal(emails.at(-1).to[0],'a@example.test');
    assert.equal(DB.raw.prepare('SELECT count(*) AS n FROM email_change_tokens').get().n,0);
    const changeRequest=await call('me/email-change','POST',{current_password:reset.password,new_email:' C@EXAMPLE.TEST '},aCookie,aLogin.csrf_token);
    assert.equal(changeRequest.status,202);
    const firstChangeMail=emails.findLast(message=>message.to[0]==='c@example.test');
    const firstChangeToken=new URLSearchParams(new URL(firstChangeMail.text.match(/https:\/\/[^\s]+/)[0]).hash.split('?')[1]).get('token');
    assert.equal((await call('me/email-change','POST',{current_password:reset.password,new_email:'c@example.test'},aCookie,aLogin.csrf_token)).status,202);
    const changeMail=emails.findLast(message=>message.to[0]==='c@example.test');
    const changeToken=new URLSearchParams(new URL(changeMail.text.match(/https:\/\/[^\s]+/)[0]).hash.split('?')[1]).get('token');
    assert.equal(DB.raw.prepare('SELECT count(*) AS n FROM email_change_tokens WHERE user_id=? AND used_at IS NULL').get(a.user_id).n,1);
    assert.equal(changeToken.length,43);
    assert.equal(DB.raw.prepare('SELECT count(*) AS n FROM email_change_tokens WHERE token_hash=?').get(await digest(changeToken)).n,1);
    const sessionsBeforeChange=DB.raw.prepare('SELECT count(*) AS n FROM sessions WHERE user_id=?').get(a.user_id).n;
    assert.equal(sessionsBeforeChange,1);
    assert.equal((await call('auth/email-change/verify','POST',{token:firstChangeToken},b.cookie)).status,400);
    const confirmChange=await call('auth/email-change/verify','POST',{token:changeToken},b.cookie);
    assert.equal(confirmChange.status,200);
    assert.match(confirmChange.headers.get('set-cookie'),/Max-Age=0/);
    assert.equal(DB.raw.prepare('SELECT email FROM users WHERE id=?').get(a.user_id).email,'c@example.test');
    assert.equal(DB.raw.prepare('SELECT count(*) AS n FROM sessions WHERE user_id=?').get(a.user_id).n,0);
    assert.equal(DB.raw.prepare('SELECT count(*) AS n FROM progress WHERE user_id=?').get(a.user_id).n,1);
    assert.equal((await call('auth/email-change/verify','POST',{token:changeToken})).status,400);
    assert.equal(DB.raw.prepare('SELECT email FROM users WHERE id=?').get(b.user_id).email,'b@example.test');
    const accountALogin = await call('auth/login','POST',{email:'c@example.test',password:reset.password});
    assert.equal(accountALogin.status,200);
    const accountACookie = accountALogin.headers.get('set-cookie').split(';')[0];
    assert.equal((await call('auth/login','POST',{email:'a@example.test',password:reset.password})).status,401);
    assert.equal(emails.filter(message=>message.to[0]==='a@example.test' && message.subject.includes('security notification')).length>=2,true);
    const bAgain=await call('auth/login','POST',{email:'b@example.test',password});
    const bCookie=bAgain.headers.get('set-cookie').split(';')[0], bLogin=await bAgain.json();
    assert.equal((await call('me/email-change','POST',{current_password:reset.password,new_email:'d@example.test'},bCookie,bLogin.csrf_token,'203.0.113.16')).status,403);
    assert.equal(DB.raw.prepare('SELECT email FROM users WHERE id=?').get(b.user_id).email,'b@example.test');
    const expiryRequest=await call('me/email-change','POST',{current_password:password,new_email:'expired@example.test'},bCookie,bLogin.csrf_token,'203.0.113.16');
    assert.equal(expiryRequest.status,202);
    const expiryMail=emails.findLast(message=>message.to[0]==='expired@example.test');
    const expiryToken=new URLSearchParams(new URL(expiryMail.text.match(/https:\/\/[^\s]+/)[0]).hash.split('?')[1]).get('token');
    DB.raw.prepare('UPDATE email_change_tokens SET expires_at=1 WHERE token_hash=?').run(await digest(expiryToken));
    assert.equal((await call('auth/email-change/verify','POST',{token:expiryToken})).status,400);
    assert.equal(DB.raw.prepare('SELECT email FROM users WHERE id=?').get(b.user_id).email,'b@example.test');
    assert.equal((await call('account','DELETE',null,b.cookie,b.csrf_token)).status,422);
    assert.equal((await call('account','DELETE',{current_password:'wrong',confirm_email:'b@example.test',confirmation:'DELETE'},b.cookie,b.csrf_token)).status,403);
    assert.equal((await call('account','DELETE',{current_password:password,confirm_email:'other@example.test',confirmation:'DELETE'},b.cookie,b.csrf_token)).status,422);
    assert.equal((await call('account','DELETE',{current_password:password,confirm_email:'b@example.test',confirmation:'delete'},b.cookie,b.csrf_token)).status,422);
    assert.equal((await call('account','DELETE',{current_password:password,confirm_email:' B@EXAMPLE.TEST ',confirmation:'DELETE'},b.cookie,b.csrf_token)).status,200);
    assert.equal((await call('me','GET',null,b.cookie)).status,401);
    assert.equal(DB.raw.prepare("SELECT count(*) AS n FROM audit_events WHERE event='account_deleted'").get().n,1);
    const bRestored=await call('auth/register','POST',payload('b@example.test'));
    assert.equal(bRestored.status,201);
    const bVerify=new URLSearchParams(new URL(emails.at(-1).text.match(/https:\/\/[^\s]+/)[0]).hash.split('?')[1]).get('token');
    const bVerifyHash = await digest(bVerify);
    const expiredRegistration = await call('auth/register','POST',payload('expired@example.test'),'','','203.0.113.84');
    assert.equal(expiredRegistration.status,201);
    const expiredVerify = new URLSearchParams(new URL(emails.at(-1).text.match(/https:\/\/[^\s]+/)[0]).hash.split('?')[1]).get('token');
    const expiredVerifyHash = await digest(expiredVerify);
    DB.raw.prepare('UPDATE action_tokens SET expires_at=1 WHERE token_hash=?').run(expiredVerifyHash);
    assert.equal((await call('auth/verify?token='+expiredVerify)).status,405);
    assert.equal((await call('auth/verify','POST',{token:expiredVerify},'', '', '203.0.113.83')).status,400);
    assert.equal(DB.raw.prepare('SELECT verified_at FROM users WHERE email=?').get('expired@example.test').verified_at,null);
    assert.equal(DB.raw.prepare('SELECT used_at FROM action_tokens WHERE token_hash=?').get(expiredVerifyHash).used_at,null);
    assert.equal((await call('auth/verify?token='+bVerify)).status,405);
    assert.equal((await call('auth/verify?token='+bVerify,'HEAD')).status,405);
    assert.equal(DB.raw.prepare('SELECT verified_at FROM users WHERE email=?').get('b@example.test').verified_at,null);
    assert.equal(DB.raw.prepare('SELECT used_at FROM action_tokens WHERE token_hash=?').get(bVerifyHash).used_at,null);
    DB.raw.prepare('UPDATE users SET verified_at=NULL WHERE id=?').run(a.user_id);
    const hostileVerify = await api(new Request('https://soyint.org/api/v1/auth/verify', { method:'POST', headers:{ Origin:'https://attacker.invalid', 'CF-Connecting-IP':'203.0.113.87', 'Content-Type':'application/json' }, body:JSON.stringify({token:bVerify}) }), env);
    assert.equal(hostileVerify.status,403);
    assert.equal(DB.raw.prepare('SELECT verified_at FROM users WHERE email=?').get('b@example.test').verified_at,null);
    assert.equal(DB.raw.prepare('SELECT used_at FROM action_tokens WHERE token_hash=?').get(bVerifyHash).used_at,null);
    const limiterRowsBeforeMissingIp = DB.raw.prepare("SELECT count(*) AS n FROM rate_limits WHERE key LIKE 'verify-email-token:%'").get().n;
    assert.equal((await call('auth/verify','POST',{token:bVerify},'', '', '')).status,503);
    assert.equal(DB.raw.prepare("SELECT count(*) AS n FROM rate_limits WHERE key LIKE 'verify-email-token:%'").get().n,limiterRowsBeforeMissingIp);
    assert.equal(DB.raw.prepare('SELECT used_at FROM action_tokens WHERE token_hash=?').get(bVerifyHash).used_at,null);
    const rateSecret = env.RATE_LIMIT_SECRET;
    env.RATE_LIMIT_SECRET = '';
    assert.equal((await call('auth/verify','POST',{token:bVerify},'', '', '203.0.113.82')).status,503);
    env.RATE_LIMIT_SECRET = rateSecret;
    const originalPrepare = DB.prepare;
    DB.prepare = sql => { if (String(sql).includes('INSERT INTO rate_limits')) throw new Error('synthetic limiter unavailable'); return originalPrepare(sql); };
    assert.equal((await call('auth/verify','POST',{token:bVerify},'', '', '203.0.113.86')).status,503);
    DB.prepare = originalPrepare;
    assert.equal(DB.raw.prepare('SELECT verified_at FROM users WHERE email=?').get('b@example.test').verified_at,null);
    assert.equal(DB.raw.prepare('SELECT used_at FROM action_tokens WHERE token_hash=?').get(bVerifyHash).used_at,null);
    assert.equal((await call('auth/verify','POST',{token:'short'},'', '', '203.0.113.82')).status,400);
    assert.equal((await call('auth/verify','POST',{token:bVerify,extra:'rejected'},'', '', '203.0.113.82')).status,400);
    const concurrentVerifications = await Promise.all([
      call('auth/verify','POST',{token:bVerify},accountACookie,'invalid-csrf','203.0.113.82'),
      call('auth/verify','POST',{token:bVerify},'', '', '203.0.113.82')
    ]);
    assert.deepEqual(concurrentVerifications.map(response=>response.status).sort(),[200,400]);
    assert.notEqual(DB.raw.prepare('SELECT verified_at FROM users WHERE email=?').get('b@example.test').verified_at,null);
    assert.equal(DB.raw.prepare('SELECT verified_at FROM users WHERE id=?').get(a.user_id).verified_at,null);
    assert.notEqual(DB.raw.prepare('SELECT used_at FROM action_tokens WHERE token_hash=?').get(bVerifyHash).used_at,null);
    assert.equal(DB.raw.prepare("SELECT count(*) AS n FROM audit_events WHERE event='email_verified' AND user_id=(SELECT id FROM users WHERE email=?)").get('b@example.test').n,1);
    assert.equal((await call('auth/verify','POST',{token:bVerify})).status,400);
    assert.equal((await call('auth/verify?token='+bVerify,'POST',{token:bVerify},'', '', '203.0.113.85')).status,400);
    const freshVerifyToken = 'L'.repeat(43);
    const freshVerifyHash = await digest(freshVerifyToken);
    const restoredBId=DB.raw.prepare('SELECT id FROM users WHERE email=?').get('b@example.test').id;
    DB.raw.prepare('INSERT INTO action_tokens(token_hash,user_id,kind,expires_at,created_at) VALUES(?,?,?,?,?)').run(freshVerifyHash,restoredBId,'verify_email',Math.floor(Date.now()/1000)+3600,Math.floor(Date.now()/1000));
    DB.raw.prepare('UPDATE users SET verified_at=NULL WHERE id=?').run(restoredBId);
    const abuseResponses = [];
    for (let i=0;i<10;i++) abuseResponses.push(await call('auth/verify','POST',{token:'invalid'},'', '', '203.0.113.84'));
    assert.deepEqual(abuseResponses.slice(0,10).map(response=>response.status),Array(10).fill(400));
    const throttledValidToken = await call('auth/verify','POST',{token:freshVerifyToken},'', '', '203.0.113.84');
    assert.equal(throttledValidToken.status,429);
    const verifyBucketKey=`verify-email-token:${await digest(`${rateSecret}:203.0.113.84`)}`;
    const verifyBucket=DB.raw.prepare('SELECT window_start FROM rate_limits WHERE key=?').get(verifyBucketKey);
    assert.equal(Number(throttledValidToken.headers.get('retry-after')),Math.max(1,verifyBucket.window_start+900-Math.floor(Date.now()/1000)));
    assert.equal(DB.raw.prepare('SELECT verified_at FROM users WHERE id=?').get(restoredBId).verified_at,null);
    assert.equal(DB.raw.prepare('SELECT used_at FROM action_tokens WHERE token_hash=?').get(freshVerifyHash).used_at,null);
    assert.equal((await call('auth/verify','POST',{token:freshVerifyToken},'', '', '203.0.113.85')).status,200);
    assert.notEqual(DB.raw.prepare('SELECT verified_at FROM users WHERE id=?').get(restoredBId).verified_at,null);
    assert.notEqual(DB.raw.prepare('SELECT used_at FROM action_tokens WHERE token_hash=?').get(freshVerifyHash).used_at,null);
    assert.equal(DB.raw.prepare('SELECT count(*) AS n FROM users').get().n,3);
    assert.equal(DB.raw.prepare("SELECT count(*) AS n FROM consents WHERE document='age_confirmation'").get().n,3);
  } finally {globalThis.fetch=originalFetch; DB.raw.close();}
});

test('verification rate-limit windows return exact reset time and reset on the boundary', async()=>{
  const DB=database();
  try {
    const first=await consumeRateLimitWindow(DB,'verify-window-test',10,900,1000);
    assert.deepEqual(first,{allowed:true,retryAfterSeconds:900,windowStart:1000});
    let last;
    for(let i=0;i<9;i++) last=await consumeRateLimitWindow(DB,'verify-window-test',10,900,1001);
    assert.deepEqual(last,{allowed:true,retryAfterSeconds:899,windowStart:1000});
    const blocked=await consumeRateLimitWindow(DB,'verify-window-test',10,900,1100);
    assert.deepEqual(blocked,{allowed:false,retryAfterSeconds:800,windowStart:1000});
    const reset=await consumeRateLimitWindow(DB,'verify-window-test',10,900,1900);
    assert.deepEqual(reset,{allowed:true,retryAfterSeconds:900,windowStart:1900});
  } finally { DB.raw.close(); }
});

test('0032 email-change storage is additive and preserves existing accounts and progress',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(readFileSync(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8'));
    db.prepare("INSERT INTO users(id,email,password_hash,password_salt,created_at,updated_at) VALUES('kept','kept@example.test','hash','salt',1,1)").run();
    db.prepare("INSERT INTO progress(user_id,item_id,mode,payload_json,revision,updated_at) VALUES('kept','word-1','reading','{}',1,1)").run();
    const migration=readFileSync(new URL('../migrations/0032_email_change_tokens.sql',import.meta.url),'utf8');
    assert.doesNotMatch(migration,/\b(?:DROP|ALTER|DELETE\s+FROM|UPDATE\s+users|UPDATE\s+progress)\b/i);
    db.exec(migration);
    assert.equal(db.prepare('SELECT email FROM users WHERE id=?').get('kept').email,'kept@example.test');
    assert.equal(db.prepare('SELECT count(*) AS n FROM progress WHERE user_id=?').get('kept').n,1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='email_change_tokens'").get().n,1);
  }finally{db.close();}
});

test('atomic limiter admits exactly the allowed request count and resets its window', async()=>{
  const db=database(); try {
    const results=await Promise.all(Array.from({length:30},()=>consumeRateLimit(db,'same-ip',5,60,100)));
    assert.equal(results.filter(Boolean).length,5);
    assert.equal(await consumeRateLimit(db,'same-ip',5,60,160),true);
  }finally {db.raw.close();}
});

test('password reset completion bounds request bytes and rate limits invalid-token attempts', async()=>{
  const DB=database();
  const env={DB,RATE_LIMIT_SECRET:'isolated-test-only'};
  const call=(ip,data)=>api(new Request('https://soyint.org/api/v1/auth/reset',{method:'POST',headers:{Origin:'https://soyint.org','CF-Connecting-IP':ip,'Content-Type':'application/json'},body:data}),env);
  try {
    const oversized=JSON.stringify({token:'invalid',password:'Valid reset password 123',confirmation:'Valid reset password 123',padding:'x'.repeat(9000)});
    assert.equal((await call('192.0.2.11',oversized)).status,413);
    const invalid=JSON.stringify({token:'invalid',password:'Valid reset password 123',confirmation:'Valid reset password 123'});
    for(let attempt=0;attempt<5;attempt++) assert.equal((await call('192.0.2.12',invalid)).status,400);
    assert.equal((await call('192.0.2.12',invalid)).status,429);
  }finally {DB.raw.close();}
});

test('registration and login apply fail-closed IP quotas before reading JSON bodies', async()=>{
  const DB=database(),env={DB,RATE_LIMIT_SECRET:'isolated-test-only',REGISTRATION_ENABLED:'true',LEGAL_APPROVED:'true',TERMS_VERSION:'v1',PRIVACY_VERSION:'v1',EMAIL_PROVIDER:'resend',RESEND_API_KEY:'mock-only',EMAIL_FROM:'Synthetic <test@example.invalid>'};
  const unread=()=>{let pulled=false;const body=new ReadableStream({pull(){pulled=true;}} ,{highWaterMark:0});return{body,wasPulled:()=>pulled};};
  try{
    for(let i=0;i<5;i++)assert.equal((await api(new Request('https://soyint.org/api/v1/auth/register',{method:'POST',headers:{Origin:'https://soyint.org','CF-Connecting-IP':'192.0.2.20','Content-Type':'application/json'},body:'{}'}),env)).status,422);
    const blocked=unread();
    assert.equal((await api(new Request('https://soyint.org/api/v1/auth/register',{method:'POST',headers:{Origin:'https://soyint.org','CF-Connecting-IP':'192.0.2.20','Content-Type':'application/json'},body:blocked.body,duplex:'half'}),env)).status,429);
    assert.equal(blocked.wasPulled(),false);
    const missingIp=unread();
    assert.equal((await api(new Request('https://soyint.org/api/v1/auth/login',{method:'POST',headers:{Origin:'https://soyint.org','Content-Type':'application/json'},body:missingIp.body,duplex:'half'}),env)).status,503);
    assert.equal(missingIp.wasPulled(),false);
  }finally{DB.raw.close();}
});

test('all authentication write quotas reject saturated IPs before parsing request bodies',async()=>{
  const DB=database(),secret='isolated-test-only',env={DB,RATE_LIMIT_SECRET:secret,REGISTRATION_ENABLED:'true',LEGAL_APPROVED:'true',TERMS_VERSION:'v1',PRIVACY_VERSION:'v1',EMAIL_PROVIDER:'resend',RESEND_API_KEY:'mock-only',EMAIL_FROM:'Synthetic <test@example.invalid>'};
  const at=Math.floor(Date.now()/1000),ip='192.0.2.22',routes=[
    ['/auth/register','register',5,900],['/auth/login','login',10,300],['/auth/resend-verification','verify-resend',3,900],['/auth/request-reset','reset',5,900],['/auth/reset','reset-complete',5,900]
  ];
  const unread=()=>{let pulled=false;const body=new ReadableStream({pull(){pulled=true;}},{highWaterMark:0});return{body,wasPulled:()=>pulled};};
  try{
    for(const [path,label,limit] of routes){
      const key=`${label}:${await digest(`${secret}:${ip}`)}`;DB.raw.prepare('INSERT INTO rate_limits(key,window_start,hit_count) VALUES(?,?,?)').run(key,at,limit);
      const source=unread(),response=await api(new Request(`https://soyint.org/api/v1${path}`,{method:'POST',headers:{Origin:'https://soyint.org','CF-Connecting-IP':ip,'Content-Type':'application/json'},body:source.body,duplex:'half'}),env);
      assert.equal(response.status,429,path);assert.equal(source.wasPulled(),false,path);
      DB.raw.prepare('DELETE FROM rate_limits WHERE key=?').run(key);
    }
  }finally{DB.raw.close();}
});

test('reset and verification resend use hashed per-account quotas across IPs with generic account responses',async()=>{
  const DB=database(),secret='synthetic-account-rate-secret',email='rate-account@example.invalid';
  const at=Math.floor(Date.now()/1000),originalFetch=globalThis.fetch;
  DB.raw.prepare("INSERT INTO users(id,email,password_hash,password_salt,verified_at,created_at,updated_at) VALUES('rate-account',?,'hash','salt',NULL,?,?)").run(email,at,at);
  const env={DB,RATE_LIMIT_SECRET:secret,WEB_ORIGIN:'https://soyint.org',PUBLIC_ORIGIN:'https://soyint.org',API_ORIGIN:'https://soyint.org',EMAIL_PROVIDER:'resend',RESEND_API_KEY:'synthetic-no-send',EMAIL_FROM:'Synthetic <test@example.invalid>'};
  globalThis.fetch=async()=>Response.json({id:'synthetic-mock'});
  const call=async(path,target,ip)=>api(new Request(`https://soyint.org/api/v1/auth/${path}`,{method:'POST',headers:{Origin:'https://soyint.org','CF-Connecting-IP':ip,'Content-Type':'application/json'},body:JSON.stringify({email:target})}),env);
  try{
    const resend=[];
    for(let i=0;i<4;i++) resend.push(await call('resend-verification',email,`192.0.2.${40+i}`));
    assert.deepEqual(await Promise.all(resend.map(async response=>[response.status,await response.json()])),Array(4).fill([200,{ok:true}]));
    assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM action_tokens WHERE user_id='rate-account' AND kind='verify_email'").get().n,3);
    const reset=[];
    for(let i=0;i<4;i++) reset.push(await call('request-reset',email,`192.0.2.${50+i}`));
    assert.deepEqual(await Promise.all(reset.map(async response=>[response.status,await response.json()])),Array(4).fill([200,{ok:true}]));
    assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM action_tokens WHERE user_id='rate-account' AND kind='reset_password'").get().n,3);
    const unknown=[];
    for(let i=0;i<4;i++) unknown.push(await call('request-reset','unknown-account@example.invalid',`192.0.2.${60+i}`));
    assert.deepEqual(await Promise.all(unknown.map(async response=>[response.status,await response.json()])),Array(4).fill([200,{ok:true}]));
    const resetKey=`reset-account:${await digest(`${secret}:account:unknown-account@example.invalid`)}`;
    const storedKey=DB.raw.prepare('SELECT key FROM rate_limits WHERE key=?').get(resetKey)?.key;
    assert.equal(storedKey,resetKey);
    assert.equal(storedKey.includes('unknown-account@example.invalid'),false);
    assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM action_tokens WHERE user_id='rate-account' AND kind='reset_password'").get().n,3);
  }finally{globalThis.fetch=originalFetch;DB.raw.close();}
});

test('password reset rejects an expired single-use token without changing the account', async()=>{
  const DB=database(),env={DB,RATE_LIMIT_SECRET:'isolated-test-only'};
  const token='synthetic-expired-reset-token',tokenHash=await digest(token),at=Math.floor(Date.now()/1000);
  DB.raw.prepare("INSERT INTO users(id,email,password_hash,password_salt,created_at,updated_at) VALUES('reset-expiry-user','reset-expiry@example.test','unchanged-hash','synthetic-salt',?,?)").run(at,at);
  DB.raw.prepare("INSERT INTO action_tokens(token_hash,user_id,kind,expires_at,used_at,created_at) VALUES(?,'reset-expiry-user','reset_password',?,NULL,?)").run(tokenHash,at-1,at-10);
  try {
    const response=await api(new Request('https://soyint.org/api/v1/auth/reset',{method:'POST',headers:{Origin:'https://soyint.org','CF-Connecting-IP':'192.0.2.13','Content-Type':'application/json'},body:JSON.stringify({token,password:'Valid reset password 123',confirmation:'Valid reset password 123'})}),env);
    assert.equal(response.status,400);assert.equal((await response.json()).error,'invalid_or_expired_token');
    assert.equal(DB.raw.prepare("SELECT password_hash FROM users WHERE id='reset-expiry-user'").get().password_hash,'unchanged-hash');
    assert.equal(DB.raw.prepare('SELECT used_at FROM action_tokens WHERE token_hash=?').get(tokenHash).used_at,null);
  }finally {DB.raw.close();}
});

test('unexpected API errors keep SQL details and learner data out of logs and responses', async()=>{
  const sentinel='LEARNER_SECRET_SENTINEL@example.test';
  const logs=[];
  const originalError=console.error;
  console.error=(...values)=>logs.push(values.map(String).join(' '));
  try {
    const DB={prepare(sql){return{bind(){return{first:async()=>{
      if(sql.includes('INSERT INTO rate_limits'))return{hit_count:1,window_start:Math.floor(Date.now()/1000)};
      throw new Error(`SQLITE_ERROR: private row ${sentinel}`);
    }}}}}};
    const response=await api(new Request('https://soyint.test/api/v1/auth/verify',{
      method:'POST',headers:{Origin:'https://soyint.test','CF-Connecting-IP':'203.0.113.25','Content-Type':'application/json'},
      body:JSON.stringify({token:'A'.repeat(43)})
    }),{DB,WEB_ORIGIN:'https://soyint.test',RATE_LIMIT_SECRET:'synthetic-only-secret'});
    assert.equal(response.status,500);
    assert.deepEqual(await response.json(),{error:'internal_error'});
    assert.equal(logs.length,1);
    assert.deepEqual(JSON.parse(logs[0]),{event:'soyint-api-error'});
    assert.equal(logs.join('\n').includes(sentinel),false);
    assert.equal(logs.join('\n').includes('SQLITE_ERROR'),false);
    assert.equal(logs.join('\n').includes('A'.repeat(43)),false);
  } finally { console.error=originalError; }
});
test('sibling-origin and navigation metadata cannot substitute for Origin',()=>{
  for(const site of ['same-site','none','cross-site']) assert.equal(sameOrigin(new Request('https://soyint.org/api/v1/auth/login',{method:'POST',headers:{'Sec-Fetch-Site':site}}),{WEB_ORIGIN:'https://soyint.org'}),false);
});
