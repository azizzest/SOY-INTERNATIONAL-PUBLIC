import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { digest, fetch as workerFetch } from '../src/index.js';
import { signTelegramLinkPayload } from '../src/telegram-link.js';

const origin='https://soyint.test',at=Math.floor(Date.now()/1000);
class Statement{constructor(db,sql,values=[]){this.db=db;this.sql=sql;this.values=values;}bind(...values){this.values=values;return this;}first(){return this.db.sqlite.prepare(this.sql).get(...this.values)||null;}all(){return{results:this.db.sqlite.prepare(this.sql).all(...this.values)};}run(){if(/\bRETURNING\b/i.test(this.sql)){const results=this.db.sqlite.prepare(this.sql).all(...this.values);return{results,meta:{changes:results.length}};}const result=this.db.sqlite.prepare(this.sql).run(...this.values);return{meta:{changes:Number(result.changes)}};}}
class D1{constructor(){this.sqlite=new DatabaseSync(':memory:');this.sqlite.exec('PRAGMA foreign_keys=ON');for(const file of ['0001_initial.sql','0002_admin_auth.sql','0003_admin_management.sql','0004_private_curriculum.sql','0005_admin_private_documents.sql','0006_university_catalog.sql','0007_university_public_filters.sql','0008_university_admissions_costs.sql','0009_university_applications_favorites_verification.sql','0010_learner_academic_profiles_outcomes.sql','0011_learner_onboarding_placement.sql','0012_course_certificates.sql','0013_official_certification_standard.sql','0014_server_verified_course_evidence.sql','0016_learning_social.sql'])this.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));}prepare(sql){return new Statement(this,sql);}batch(statements){this.sqlite.exec('BEGIN');try{const result=statements.map(s=>s.run());this.sqlite.exec('COMMIT');return result;}catch(error){this.sqlite.exec('ROLLBACK');throw error;}}}
const env=()=>({DB:new D1(),WEB_ORIGIN:origin,RATE_LIMIT_SECRET:'isolated-test',FRIENDS_ENABLED:'true',TELEGRAM_LINKING_ENABLED:'true',TELEGRAM_LINK_SECRET:'test-link-secret-with-sufficient-entropy',TELEGRAM_BOT_USERNAME:'soyint_support_bot'});
async function user(env,id){const token=`token-${id}`,csrf=`csrf-${id}`;env.DB.sqlite.prepare('INSERT INTO users(id,email,password_hash,password_salt,display_name,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(id,`${id}@example.invalid`,'x','y',id,at,at,at);env.DB.sqlite.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').run(await digest(token),id,csrf,at+3600,at,at);return{cookie:`soyint_session=${token}`,csrf};}
async function call(env,path,person={},method='GET',body,ip='203.0.113.25'){const response=await workerFetch(new Request(`${origin}${path}`,{method,headers:{Origin:origin,'Sec-Fetch-Site':'same-origin','Content-Type':'application/json',...(ip?{'CF-Connecting-IP':ip}:{}),...(person.cookie?{Cookie:person.cookie}:{}),...(person.csrf?{'X-CSRF-Token':person.csrf}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);return{status:response.status,data:await response.json()};}
test('friend lookup fails closed when trusted client IP or limiter secret is unavailable',async()=>{
  for(const unavailable of ['ip','secret','placeholder']){
    const e=env(),alice=await user(e,`limit-${unavailable}`);
    if(unavailable==='secret')delete e.RATE_LIMIT_SECRET;
    if(unavailable==='placeholder')e.RATE_LIMIT_SECRET='configure-me';
    const ip=unavailable==='ip'?null:'203.0.113.25';
    const response=await call(e,'/api/v1/friends/find?code=ABCDEFGHJKLMNPQR',alice,'GET',undefined,ip);
    assert.equal(response.status,503);
    assert.deepEqual(response.data,{error:'rate_limit_unavailable'});
    assert.equal(e.DB.sqlite.prepare('SELECT COUNT(*) n FROM rate_limits').get().n,0);
    e.DB.sqlite.close();
  }
});
test('friend lookup fails closed when limiter storage fails before target lookup',async()=>{
 const e=env(),alice=await user(e,'limit-storage-failure'),prepare=e.DB.prepare.bind(e.DB);let targetLookup=false;
 e.DB.prepare=sql=>{
   if(/INSERT INTO rate_limits/i.test(sql))throw new Error('synthetic limiter storage failure');
   if(/FROM learner_preferences p JOIN users u/i.test(sql))targetLookup=true;
   return prepare(sql);
 };
 const response=await call(e,'/api/v1/friends/find?code=ABCDEFGHJKLMNPQR',alice);
 assert.equal(response.status,500);
 assert.deepEqual(response.data,{error:'internal_error'});
 assert.equal(targetLookup,false);
 e.DB.sqlite.close();
});
test('friends require verified sessions, exact codes, mutual sharing, and owner-only decisions',async()=>{
 const e=env(),alice=await user(e,'alice'),bob=await user(e,'bob'),mallory=await user(e,'mallory');
 assert.equal((await call(e,'/api/v1/friends/me')).status,401);
 const a=(await call(e,'/api/v1/friends/me',alice)).data,b=(await call(e,'/api/v1/friends/me',bob)).data;
 assert.match(a.public_code,/^[A-HJ-NP-Z2-9]{16}$/);assert.notEqual(a.public_code,b.public_code);
 assert.equal((await call(e,'/api/v1/friends/find?code='+b.public_code.slice(0,8),alice)).status,404);
 assert.equal((await call(e,'/api/v1/friends/find?code='+a.public_code,alice)).status,404);
 assert.equal((await call(e,'/api/v1/friends/requests',alice,'POST',{public_code:b.public_code})).status,201);
 assert.equal((await call(e,'/api/v1/friends/requests',alice,'POST',{public_code:b.public_code})).status,409);
 const pending=(await call(e,'/api/v1/friends',bob)).data.incoming[0];assert.equal(pending.display_name,'alice');
 assert.equal((await call(e,`/api/v1/friends/requests/${pending.id}/accept`,mallory,'POST',{acknowledge_statistics_sharing:true})).status,404);
 assert.equal((await call(e,`/api/v1/friends/requests/${pending.id}/accept`,bob,'POST',{})).status,422);
 assert.equal((await call(e,`/api/v1/friends/requests/${pending.id}/accept`,bob,'POST',{acknowledge_statistics_sharing:true})).status,200);
 assert.equal((await call(e,`/api/v1/friends/requests/${pending.id}/accept`,bob,'POST',{acknowledge_statistics_sharing:true})).status,404);
 assert.equal((await call(e,`/api/v1/friends/${b.public_code}/stats`,alice)).status,403);
 assert.equal((await call(e,'/api/v1/friends/preferences',alice,'PUT',{share_statistics:true,share_telegram:false})).status,200);
 assert.equal((await call(e,`/api/v1/friends/${b.public_code}/stats`,alice)).status,403);
 assert.equal((await call(e,'/api/v1/friends/preferences',bob,'PUT',{share_statistics:true,share_telegram:false})).status,200);
 assert.equal((await call(e,`/api/v1/friends/${b.public_code}/stats`,alice)).status,200);
 assert.equal((await call(e,`/api/v1/friends/${b.public_code}/stats`,mallory)).status,403);
 assert.equal((await call(e,`/api/v1/friends/${b.public_code}/block`,alice,'POST',{})).status,200);
 assert.equal((await call(e,`/api/v1/friends/${b.public_code}/stats`,alice)).status,403);
 assert.equal((await call(e,'/api/v1/friends/find?code='+a.public_code,bob)).status,404);
 e.DB.sqlite.close();
});
test('Telegram linking is short-lived, sender bound, single use, and safely unlinked',async()=>{
 const e=env(),alice=await user(e,'link-alice'),bob=await user(e,'link-bob');
 assert.equal((await call(e,'/api/v1/telegram-link/start',{},'POST',{username:'Alice_User'})).status,401);
 assert.equal((await call(e,'/api/v1/telegram-link/unlink',{},'POST',{})).status,401);
 let result=await call(e,'/api/v1/telegram-link/start',alice,'POST',{username:'Alice_User'});assert.equal(result.status,200);assert.match(result.data.deep_link,/^https:\/\/t\.me\/soyint_support_bot\?start=link_[A-Za-z0-9_-]{32}$/);
 const challenge=result.data.deep_link.split('link_')[1],payload=JSON.stringify({challenge,telegram_user_id:'123456789',telegram_username:'Alice_User'});
 const signature=await signTelegramLinkPayload(e.TELEGRAM_LINK_SECRET,payload);
 let response=await workerFetch(new Request(`${origin}/internal/telegram-link/claim`,{method:'POST',headers:{'X-SOYINT-Link-Signature':'bad'},body:payload}),e);assert.equal(response.status,403);
 response=await workerFetch(new Request(`${origin}/internal/telegram-link/claim`,{method:'POST',headers:{'X-SOYINT-Link-Signature':signature},body:payload}),e);assert.equal(response.status,200);const claim=await response.json();assert.match(claim.code,/^\d{6}$/);
 response=await workerFetch(new Request(`${origin}/internal/telegram-link/claim`,{method:'POST',headers:{'X-SOYINT-Link-Signature':signature},body:payload}),e);assert.equal(response.status,409);
 assert.equal((await call(e,'/api/v1/telegram-link/verify',bob,'POST',{challenge_id:result.data.challenge_id,code:claim.code})).status,409);
 assert.equal((await call(e,'/api/v1/telegram-link/verify',alice,'POST',{challenge_id:result.data.challenge_id,code:'000000'})).status,422);
 assert.equal((await call(e,'/api/v1/telegram-link/verify',alice,'POST',{challenge_id:result.data.challenge_id,code:claim.code})).status,200);
 assert.equal((await call(e,'/api/v1/telegram-link/verify',alice,'POST',{challenge_id:result.data.challenge_id,code:claim.code})).status,409);
 assert.equal((await call(e,'/api/v1/telegram-link/unlink',alice,'POST',{})).status,200);assert.equal((await call(e,'/api/v1/telegram-link/status',alice)).data.linked,false);
 const expired=await call(e,'/api/v1/telegram-link/start',alice,'POST',{username:'Alice_User'});assert.equal(expired.status,200);
 const expiredChallenge=expired.data.deep_link.split('link_')[1],expiredPayload=JSON.stringify({challenge:expiredChallenge,telegram_user_id:'987654321',telegram_username:'Alice_User'});
 const expiredSignature=await signTelegramLinkPayload(e.TELEGRAM_LINK_SECRET,expiredPayload);
 response=await workerFetch(new Request(`${origin}/internal/telegram-link/claim`,{method:'POST',headers:{'X-SOYINT-Link-Signature':expiredSignature},body:expiredPayload}),e);assert.equal(response.status,200);
 e.DB.sqlite.prepare('UPDATE telegram_link_challenges SET expires_at=? WHERE id=?').run(at-1,expired.data.challenge_id);
 assert.equal((await call(e,'/api/v1/telegram-link/verify',alice,'POST',{challenge_id:expired.data.challenge_id,code:(await response.json()).code})).status,409);
 assert.equal((await workerFetch(new Request(`${origin}/internal/telegram-link/claim`,{method:'POST',headers:{'X-SOYINT-Link-Signature':expiredSignature},body:expiredPayload}),e)).status,409);
 e.DB.sqlite.close();
});

test('Telegram request bodies enforce streamed byte caps with missing or understated lengths',async()=>{
 const e=env(),alice=await user(e,'link-body-cap');
 const oversized=async(path,{headers={},originHeader=origin}={})=>{
  let canceled=false;const request=new Request(`${origin}${path}`,{method:'POST',headers:{...(originHeader?{Origin:originHeader}:{}),'Sec-Fetch-Site':originHeader===origin?'same-origin':'cross-site','Content-Type':'application/json',...(path.startsWith('/api/')?{Cookie:alice.cookie,'X-CSRF-Token':alice.csrf}:{}),...headers},body:new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(2049));},cancel(){canceled=true;}},{highWaterMark:0}),duplex:'half'});
  return{response:await workerFetch(request,e),isCanceled:()=>canceled};
 };
 for(const headers of [{},{'Content-Length':'1'}]){
  const start=await oversized('/api/v1/telegram-link/start',{headers});assert.equal(start.response.status,413);assert.equal(start.isCanceled(),true);
  const claim=await oversized('/internal/telegram-link/claim',{headers});assert.equal(claim.response.status,400);assert.equal(claim.isCanceled(),true);
 }
 const crossSite=await oversized('/internal/telegram-link/claim',{originHeader:'https://attacker.invalid'});assert.equal(crossSite.response.status,403);assert.equal(crossSite.isCanceled(),true);
 assert.equal(e.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM telegram_link_challenges').get().n,0);
 e.DB.sqlite.close();
});
