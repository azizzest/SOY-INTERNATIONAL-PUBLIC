import { readFileSync } from 'node:fs';
import { submitGuided, seedVerifiedSession } from './helpers/verified-progression.mjs';
import { WRITING_ASSETS } from '../src/writing-assets.generated.js';
// Trace the immutable, checksum-verified reference. Small offsets distinguish
// separate attempts without changing the reference inventory.
function traceFor(char, offset=0) {
  return [WRITING_ASSETS[char].medians.map(stroke => {
    const points=stroke.length<=40?stroke:Array.from({length:40},(_,i)=>stroke[Math.round(i*(stroke.length-1)/39)]);
    return points.map(([x,y],i)=>[
      Math.max(0,Math.min(1000,Math.round(x/1024*1000)+(i===0 ? (x>512?-offset:offset) : 0))),
      Math.max(0,Math.min(1000,Math.round((900-y)/1024*1000)))
    ]);
  })];
}
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { assemblyQuestion, validAssemblyAnswer, gradeAssembly } from '../src/slm-character-assembly.js';
import { questionsFor, publicQuestions, grade, resultDetails, handleSlmAssessment } from '../src/slm-assessments.js';
import { practiceReceipts, writePractice } from '../src/slm-writing-practice.js';
import { HANDWRITING_VERSION } from '../src/slm-handwriting.js';

test('assembly validates ownership and order without exposing keys', () => {
  const q=assemblyQuestion({word_id:'w',hanzi:'人人山',character_assembly_v1:{verification_status:'approved',components:['人','人','山']},pinyin:'ren ren shan',meaning:'people mountain'});
  assert.equal(q.prompt,'people mountain');
  assert.equal(q.assembly_version,2);
  assert.deepEqual(q.assembly.tiles.map(t=>t.label).sort(),['人','人','山'].sort());
  assert.equal(assemblyQuestion({word_id:'w',hanzi:'bad\ntext',meaning:'test'}),null);
  assert.equal(assemblyQuestion({word_id:'w',hanzi:'一',meaning:''}),null);
  const [a,b,c]=q.correct_tile_ids;
  assert.equal(gradeAssembly({tile_ids:[b,a,c]},q),true);
  assert.equal(gradeAssembly({tile_ids:[c,b,a]},q),false);
  const legacy={...q,assembly_version:undefined};
  assert.equal(gradeAssembly({tile_ids:[b,a,c]},legacy),true);
  for(const answer of [null,{tile_ids:[a,a,c]},{tile_ids:[a,b,'foreign']}]) assert.equal(validAssemblyAnswer(answer,q),false);
  const words=[...'一二三四'].map((hanzi,i)=>({word_id:'w'+i,hanzi,pinyin:'p'+i,meaning_en:[['one','two','three','four'][i]],character_assembly_v1:{verification_status:'approved',components:['口',hanzi]}}));
  const questions=questionsFor(words,'en',words,true);
  const projected=publicQuestions(questions);
  assert.deepEqual(projected.independent_writing,[]);
  assert.equal(JSON.stringify(projected).includes('correct_tile_ids'),false);
  const answers=Object.fromEntries(Object.entries(questions).map(([section,rows])=>[section,Object.fromEntries(rows.map(row=>[row.word_id,section==='character_assembly'?{tile_ids:row.correct_tile_ids}:row.answer]))]));
  const score=grade(questions,answers);
  assert.equal(score.passed,4);
  const details=resultDetails(questions,answers,score);
  assert.equal(details.sections.character_assembly.correct,4);
  assert.equal(details.answers_by_word.w0.character_assembly.correct_answer,'一');
});

function database(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`
 CREATE TABLE slm_assessment_attempts(id TEXT PRIMARY KEY,user_id TEXT,level INTEGER,lesson_id TEXT,kind TEXT,status TEXT,result_json TEXT,section TEXT,question_position INTEGER,revision INTEGER,passed INTEGER,submitted_at INTEGER);
 CREATE TABLE slm_assessment_word_results(attempt_id TEXT,word_id TEXT,section TEXT,passed INTEGER,result_json TEXT,UNIQUE(attempt_id,word_id,section));
 CREATE TABLE slm_retention_schedules(user_id TEXT,level INTEGER,lesson_id TEXT,initial_attempt_id TEXT,first_passed_at INTEGER,eligible_at INTEGER,UNIQUE(user_id,level,lesson_id));
 CREATE TABLE slm_writing_attempts(id TEXT PRIMARY KEY,user_id TEXT,level INTEGER,word_id TEXT,session_id TEXT,mode TEXT,idempotency_key TEXT,input_json TEXT,result_json TEXT,created_at INTEGER);
 CREATE TABLE slm_learning_sessions(id TEXT PRIMARY KEY,user_id TEXT,level INTEGER,current_word_id TEXT,status TEXT,lesson_id TEXT);
 CREATE TABLE slm_lesson_words(level INTEGER,lesson_id TEXT,word_id TEXT);
 CREATE TABLE slm_curriculum_memberships(level INTEGER,word_id TEXT,public_payload_json TEXT);
 CREATE TABLE slm_final_exams(user_id TEXT,level INTEGER,status TEXT);

 `);
 sql.exec(readFileSync(new URL('../migrations/0061_non_replayable_progress.sql',import.meta.url),'utf8').replaceAll('REFERENCES users(id) ON DELETE CASCADE',''));

 function statement(query,values=[]){return {bind(...args){return statement(query,args)},async first(){return sql.prepare(query).get(...values)??null},async all(){return {results:sql.prepare(query).all(...values)}},async run(){if(/RETURNING/i.test(query)){const results=sql.prepare(query).all(...values);return {results,meta:{changes:results.length}};}return {meta:{changes:Number(sql.prepare(query).run(...values).changes)}}}}}
 return {sql,prepare:statement,async batch(items){sql.exec('BEGIN');try{const results=[];for(const item of items)results.push(await item.run());sql.exec('COMMIT');return results}catch(error){sql.exec('ROLLBACK');throw error}}};
}
test('submitted assessment retains results and actual review schedule on retry',async()=>{
 const DB=database();
 const words=[...'一二三四'].map((hanzi,i)=>({word_id:'w'+i,hanzi,pinyin:'p'+i,meaning_en:[['one','two','three','four'][i]],character_assembly_v1:{verification_status:'approved',components:['口',hanzi]}}));
 const questions=questionsFor(words,'en',words,true);
 const answers=Object.fromEntries(Object.entries(questions).map(([section,rows])=>[section,Object.fromEntries(rows.map(row=>[row.word_id,section==='character_assembly'?{tile_ids:row.correct_tile_ids}:row.answer]))]));
 DB.sql.prepare('INSERT INTO slm_assessment_attempts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('a','u',1,'lesson','initial','in_progress',JSON.stringify({questions,answers}),'hanzi_translation',0,1,null,null,1);
 const current={row:{id:'u',verified_at:1,csrf_token:'csrf'}},env={DB};
 const submit=()=>handleSlmAssessment(new Request('https://example.test/api/v1/slm/assessment/submit',{method:'POST',headers:{'X-CSRF-Token':'csrf'},body:JSON.stringify({attempt_id:'a'})}),env,current,new URL('https://example.test/api/v1/slm/assessment/submit'));
 const result=await (await submit()).json();
 assert.equal(result.passed,true);assert.equal(result.next_review_at,result.completed_at+604800);
 assert.equal(result.sections.character_assembly.correct,4);
 const duplicate=await (await submit()).json();
 assert.equal(duplicate.passed,true);assert.equal(duplicate.next_review_at,result.next_review_at);assert.equal(duplicate.duplicate,true);
 const get=await handleSlmAssessment(new Request('https://example.test/api/v1/slm/assessment?attempt_id=a'),env,current,new URL('https://example.test/api/v1/slm/assessment?attempt_id=a'));
 assert.equal((await get.json()).result.passed,true);
 DB.sql.close();
});
test('receipts exclude old versions and completed saves replay without new writes',async()=>{
 const DB=database();
 DB.sql.prepare('INSERT INTO slm_learning_sessions VALUES(?,?,?,?,?,?,NULL)').run('s','u',1,'w','completed','l');
 DB.sql.prepare('INSERT INTO slm_lesson_words VALUES(?,?,?)').run(1,'l','w');
 DB.sql.prepare('INSERT INTO slm_curriculum_memberships VALUES(?,?,?)').run(1,'w',JSON.stringify({hanzi:'一'}));
 const input=JSON.stringify({cells:[],skip:false});
 const insert=DB.sql.prepare('INSERT INTO slm_writing_attempts VALUES(?,?,?,?,?,?,?,?,?,?)');
 insert.run('old','u',1,'w','s','guided','old-key-1',input,JSON.stringify({version:'old',outcome:'passed'}),1);
 insert.run('new','u',1,'w','s','guided','new-key-1',input,JSON.stringify({version:HANDWRITING_VERSION,outcome:'passed'}),2);
 assert.equal((await practiceReceipts(DB,'u','s')).w?.guided||0,0);
 const reply=await writePractice(DB,'u',{session_id:'s',word_id:'w',level:1,mode:'guided',idempotency_key:'new-key-1',cells:[]},(body,status=200)=>Response.json(body,{status}));
 assert.equal((await reply.json()).duplicate,true);
 DB.sql.close();
});
test('profile updates preserve omitted fields and enforce CSRF',async()=>{
 const {fetch:workerFetch,digest}=await import('../src/index.js');
 const DB=database();
 DB.sql.exec(`CREATE TABLE users(id TEXT,email TEXT,display_name TEXT,language TEXT,hsk_level TEXT,verified_at INTEGER,active INTEGER,updated_at INTEGER);
 CREATE TABLE sessions(token_hash TEXT,user_id TEXT,csrf_token TEXT,expires_at INTEGER,created_at INTEGER);`);
 DB.sql.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?)').run('u','u@example.test','Original','en','1',1,1,1);
 DB.sql.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(await digest('synthetic-token'),'u','csrf',Math.floor(Date.now()/1000)+3600,1);
 const update=(body,csrf='csrf')=>workerFetch(new Request('https://example.test/api/v1/me',{method:'PUT',headers:{Origin:'https://example.test',Cookie:'soyint_session=synthetic-token','X-CSRF-Token':csrf},body:JSON.stringify(body)}),{DB});
 assert.equal((await update({display_name:'New name'})).status,200);
 assert.equal((await update({language:'ru'})).status,200);
 assert.equal((await update({hsk_level:'4'},'wrong')).status,403);
 assert.equal((await update({language:null})).status,422);
 const row=DB.sql.prepare('SELECT display_name,language,hsk_level FROM users').get();
 assert.deepEqual({...row},{display_name:'New name',language:'ru',hsk_level:'1'});
 DB.sql.close();
});
test('public SLM certificate verification omits private fields',async()=>{
 const {fetch:workerFetch}=await import('../src/index.js');
 const DB=database();
 DB.sql.exec(`CREATE TABLE rate_limits(key TEXT PRIMARY KEY,window_start INTEGER,hit_count INTEGER);
 CREATE TABLE slm_certificates(certificate_number TEXT,level INTEGER,issued_at INTEGER,recipient_name TEXT);`);
 const number='SOY-SLM-'+'A'.repeat(32);
 DB.sql.prepare('INSERT INTO slm_certificates VALUES(?,?,?,?)').run(number,2,123,'Private');
 const response=await workerFetch(new Request('https://example.test/api/v1/public/certificates/'+number,{headers:{'CF-Connecting-IP':'192.0.2.1'}}),{DB,RATE_LIMIT_SECRET:'synthetic-test-secret'});
 assert.equal(response.status,200);
 const data=await response.json();assert.equal(data.authentic,true);assert.equal(data.certificate.level,2);
 assert.equal(JSON.stringify(data).includes('Private'),false);
 DB.sql.close();
});
test('registration commits consents and token together and rolls back failed writes',async t=>{
 const {fetch:workerFetch}=await import('../src/index.js');
 const DB=database();
 DB.sql.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password_hash TEXT,password_salt TEXT,display_name TEXT,created_at INTEGER,updated_at INTEGER);
 CREATE TABLE learner_onboarding(user_id TEXT PRIMARY KEY,status TEXT,created_at INTEGER,updated_at INTEGER);
 CREATE TABLE consents(user_id TEXT,document TEXT,version TEXT,accepted_at INTEGER);
 CREATE TABLE action_tokens(token_hash TEXT PRIMARY KEY,user_id TEXT,kind TEXT,expires_at INTEGER,created_at INTEGER);
 CREATE TABLE audit_events(user_id TEXT,event TEXT,created_at INTEGER,metadata_json TEXT);
 CREATE TABLE rate_limits(key TEXT PRIMARY KEY,window_start INTEGER,hit_count INTEGER);`);
 const outbound=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:200}));
 const env={DB,REGISTRATION_ENABLED:'true',LEGAL_APPROVED:'true',EMAIL_PROVIDER:'test',EMAIL_PROVIDER_URL:'https://mail.example.test',EMAIL_PROVIDER_SECRET:'synthetic',EMAIL_FROM:'test@example.test',API_ORIGIN:'https://example.test',WEB_ORIGIN:'https://example.test',RATE_LIMIT_SECRET:'synthetic-test-secret',TERMS_VERSION:'v1',PRIVACY_VERSION:'v1',PASSWORD_ITERATIONS:'1000'};
 const register=email=>workerFetch(new Request('https://example.test/api/v1/auth/register',{method:'POST',headers:{Origin:'https://example.test','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify({email,password:'synthetic-password',displayName:'Test',ageConfirmed:true,termsAccepted:true,privacyAcknowledged:true,termsVersion:'v1',privacyVersion:'v1'})}),env);
 assert.equal((await register('a@example.test')).status,201);
 assert.equal(outbound.mock.callCount(),1);
 assert.equal(DB.sql.prepare('SELECT count(*) n FROM consents').get().n,3);
 assert.equal(DB.sql.prepare('SELECT count(*) n FROM action_tokens').get().n,1);
 DB.sql.exec("CREATE TRIGGER reject_consent BEFORE INSERT ON consents BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;");
 assert.equal((await register('b@example.test')).status,500);
 assert.equal(DB.sql.prepare('SELECT count(*) n FROM users').get().n,1);
 assert.equal(DB.sql.prepare('SELECT count(*) n FROM learner_onboarding').get().n,1);
 assert.equal(outbound.mock.callCount(),1);
 DB.sql.close();
});
test('guided practice earns three server-validated receipts without replay inflation',async()=>{
 const DB=database();
 DB.sql.exec('CREATE UNIQUE INDEX writing_idempotency ON slm_writing_attempts(user_id,idempotency_key)');
 DB.sql.prepare('INSERT INTO slm_learning_sessions VALUES(?,?,?,?,?,?,NULL)').run('s','u',1,'w','in_progress','l');
 DB.sql.prepare('INSERT INTO slm_lesson_words VALUES(?,?,?)').run(1,'l','w');
 DB.sql.prepare('INSERT INTO slm_curriculum_memberships VALUES(?,?,?)').run(1,'w',JSON.stringify({hanzi:'一'}));
 DB.sql.prepare('UPDATE slm_learning_sessions SET progression_version=1 WHERE id=?').run('s');
 const send=(n,cells)=>submitGuided(DB,'u',{session_id:'s',word_id:'w',level:1,mode:'guided',idempotency_key:'guided-key-'+n,cells});
 try {
   for(let n=0;n<3;n++){
     const response=await send(n,traceFor('一',n*20));
     assert.equal(response.status,201);
     const result=await response.json();
     assert.equal(result.grade.outcome,'passed');
     assert.equal(result.receipt.guided,n+1);
     if(n===0){
       const copied=await send(9,traceFor('一',0));
       assert.equal(copied.status,409,'a new key and challenge cannot replay the same trace');
       assert.equal((await practiceReceipts(DB,'u','s')).w.guided,1);
       const row=DB.sql.prepare('SELECT challenge_id FROM slm_progression_events LIMIT 1').get();
       const stolen=await writePractice(DB,'u',{session_id:'s',word_id:'w',level:1,mode:'guided',
         idempotency_key:'different-key',challenge_id:row.challenge_id,cells:traceFor('一',40)},(body,status=200)=>Response.json(body,{status}));
       assert.equal(stolen.status,409,'a consumed challenge cannot authorize another attempt');
     }
   }
   const replay=await send(0,traceFor('一',0));
   assert.equal((await replay.json()).receipt.guided,3);
   const fourth=await send(3,traceFor('一',3));
   assert.equal(fourth.status,409);
   assert.equal((await practiceReceipts(DB,'u','s')).w.guided,3);
   const skip=await writePractice(DB,'u',{session_id:'s',word_id:'w',level:1,mode:'independent',
     idempotency_key:'legacy-skip-key',cells:[],skip:true},(body,status=200)=>Response.json(body,{status}));
   assert.equal(skip.status,201);
   assert.equal((await skip.json()).receipt.independent,'skipped');
   assert.equal(DB.sql.prepare('SELECT status FROM slm_learning_sessions WHERE id=?').get('s').status,'in_progress');
   assert.equal((await practiceReceipts(DB,'u','s')).w.guided,3);
 } finally {DB.sql.close();}
});
test('reference import requires matching provenance and emits a valid module',async()=>{
 const {compileReferences}=await import('../../../tools/import-chai-writing-references.mjs');
 const {createHash}=await import('node:crypto');
 const input={'一':{medians:[[[100,800],[900,800]]]}},bytes=Buffer.from(JSON.stringify(input));
 const manifest={schema_version:1,approval_status:'approved',source_url:'https://example.test/source',license:'synthetic',approval_reference:'test',sha256:createHash('sha256').update(bytes).digest('hex')};
 const output=compileReferences(input,manifest,bytes);
 const module=await import('data:text/javascript;base64,'+Buffer.from(output).toString('base64'));
 assert.deepEqual(module.WRITING_ASSETS,input);
 assert.throws(()=>compileReferences(input,{...manifest,sha256:'0'.repeat(64)},bytes));
 assert.throws(()=>compileReferences(input,{...manifest,approval_status:'pending'},bytes));
 assert.throws(()=>compileReferences({'一':{medians:[[[0,0],[2000,0]]]}},manifest,bytes));
});

function syntheticAnswer(section, question, words, locale) {
    const word = words.find(w => w.word_id === question.word_id);
    if (!word) {
        return null; // Word not found
    }

    let result;
    switch (section) {
        case 'hanzi_translation':
            result = question.options.indexOf(word['meaning_' + locale][0]);
            break;
        case 'pinyin_hanzi':
            result = question.options.indexOf(word.hanzi);
            break;
        case 'character_assembly': {
            const used = new Set();
            result = {
                tile_ids: Array.from(word.hanzi).map(label => {
                  const tile = question.assembly.tiles.find(t => t.label === label && !used.has(t.id));
                  used.add(tile.id);
                  return tile.id;
                })
            };
            break;
        }
        default:
            result = null; // Unknown question type
    }

    return result;
}
test('synthetic HSK 1–4 EN/RU/TJ guided, initial and delayed assembly journeys',async()=>{
 const DB=database();
 DB.sql.exec(`
 ALTER TABLE slm_assessment_attempts ADD COLUMN idempotency_key TEXT;
 ALTER TABLE slm_assessment_attempts ADD COLUMN created_at INTEGER;
 CREATE UNIQUE INDEX attempt_idempotency ON slm_assessment_attempts(user_id,idempotency_key);
 ALTER TABLE slm_lesson_words ADD COLUMN ordinal INTEGER;
 ALTER TABLE slm_learning_sessions ADD COLUMN answers_json TEXT;
 ALTER TABLE slm_learning_sessions ADD COLUMN updated_at INTEGER;
 ALTER TABLE slm_retention_schedules ADD COLUMN status TEXT DEFAULT 'scheduled';
 ALTER TABLE slm_retention_schedules ADD COLUMN delayed_attempt_id TEXT;
 CREATE UNIQUE INDEX writing_idempotency ON slm_writing_attempts(user_id,idempotency_key);
 CREATE TABLE slm_vocabulary_progress(user_id TEXT,level INTEGER,word_id TEXT,state TEXT,revision INTEGER,updated_at INTEGER,UNIQUE(user_id,level,word_id));
 CREATE TABLE slm_recovery_pool(user_id TEXT,level INTEGER,word_id TEXT,added_at INTEGER,UNIQUE(user_id,level,word_id));
 `);
 const chars=[...'一人山水口中火土日'];
 const words=chars.map((hanzi,i)=>({word_id:'w'+i,hanzi,pinyin:'p'+i,meaning_en:['en-'+i],meaning_ru:['ru-'+i],meaning_tg:['tg-'+i],
   character_assembly_v1:{verification_status:'approved',components:['left-w'+i,'right-w'+i]}}));
 const env={DB,SLM_VERIFIED_LESSON_ASSESSMENTS_ENABLED:'true',SLM_CHARACTER_ASSEMBLY_V1_ENABLED:'true'};
 const call=(path,current,method,body)=>handleSlmAssessment(new Request('https://example.test'+path,{method,headers:{'X-CSRF-Token':'csrf'},body:JSON.stringify(body)}),env,current,new URL('https://example.test'+path));
 const respond=(section,q,locale)=>syntheticAnswer(section,q,words,locale);
 try {
   for(let level=1;level<=4;level++){
     const lesson='hsk-'+level+'-v2-lesson-001';
     for(let i=0;i<words.length;i++){
       DB.sql.prepare('INSERT INTO slm_curriculum_memberships VALUES(?,?,?)').run(level,words[i].word_id,JSON.stringify(words[i]));
       DB.sql.prepare('INSERT INTO slm_lesson_words VALUES(?,?,?,?)').run(level,lesson,words[i].word_id,i);
     }
     for(const locale of ['en','ru','tg']){
       const user='synthetic-'+level+'-'+locale, session='session-'+user;
       const current={row:{id:user,verified_at:1,hsk_level:'4',language:locale,csrf_token:'csrf'}};
       DB.sql.prepare('INSERT INTO slm_learning_sessions VALUES(?,?,?,?,?,?,?,?,NULL)').run(session,user,level,words[0].word_id,'in_progress',lesson,'[]',1);
       DB.sql.prepare('UPDATE slm_learning_sessions SET progression_version=1 WHERE id=?').run(session);
       const start=kind=>call('/api/v1/slm/assessments',current,'POST',{level,lesson_id:lesson,kind,language:locale,idempotency_key:kind+'-'+user});
       assert.equal((await start('initial')).status,409);
       for(const word of words){
         DB.sql.prepare('UPDATE slm_learning_sessions SET current_word_id=? WHERE id=?').run(word.word_id,session);
         for(let n=0;n<3;n++){
           const result=await submitGuided(DB,user,{session_id:session,word_id:word.word_id,level,mode:'guided',
             idempotency_key:'practice-'+user+'-'+word.word_id+'-'+n,cells:traceFor(word.hanzi,n*20)});
           assert.equal(result.status,201);
         }
       }
       DB.sql.prepare("UPDATE slm_learning_sessions SET status='completed',answers_json=? WHERE id=?").run('[{"phase":"complete"}]',session);
       async function complete(kind){
         const started=await start(kind);assert.equal(started.status,201);
         const attempt=await started.json();let revision=attempt.revision;
         assert.equal(JSON.stringify(attempt.questions).includes('correct_tile_ids'),false);
         for(const section of ['hanzi_translation','pinyin_hanzi','character_assembly']){
           for(const q of attempt.questions[section]){
             const saved=await call('/api/v1/slm/assessment',current,'PUT',{attempt_id:attempt.attempt_id,expected_revision:revision,section,word_id:q.word_id,answer:respond(section,q,locale)});
             assert.equal(saved.status,200);revision++;
           }
         }
         const response=await call('/api/v1/slm/assessment/submit',current,'POST',{attempt_id:attempt.attempt_id});
         assert.equal(response.status,200);
         const result=await response.json();assert.equal(result.passed,true);assert.equal(result.score.passed,9);
         return result;
       }
       const initial=await complete('initial');assert.equal(initial.next_review_at,initial.completed_at+604800);
       assert.equal((await start('delayed')).status,403);
       const clock=Date.now;let delayed;try{Date.now=()=> (initial.completed_at+604801)*1000;delayed=await complete('delayed');}finally{Date.now=clock;}assert.equal(delayed.next_review_at,null);
       assert.equal(DB.sql.prepare('SELECT status FROM slm_verified_retention_schedules WHERE user_id=?').get(user).status,'completed');
       assert.equal(DB.sql.prepare("SELECT count(*) n FROM slm_vocabulary_progress WHERE user_id=? AND state='MASTERED'").get(user).n,9);
     }
   }
 } finally {DB.sql.close();}
});
test('legacy delayed results retain their contract and invalid sections cannot claim a schedule',async()=>{
 const {persistDelayedResults}=await import('../src/slm.js');
 const DB=database();
 DB.sql.exec(`
 ALTER TABLE slm_retention_schedules ADD COLUMN status TEXT DEFAULT 'scheduled';
 ALTER TABLE slm_retention_schedules ADD COLUMN delayed_attempt_id TEXT;
 CREATE TABLE slm_vocabulary_progress(user_id TEXT,level INTEGER,word_id TEXT,state TEXT,revision INTEGER,updated_at INTEGER,UNIQUE(user_id,level,word_id));
 CREATE TABLE slm_recovery_pool(user_id TEXT,level INTEGER,word_id TEXT,added_at INTEGER,UNIQUE(user_id,level,word_id));
 `);
 DB.sql.prepare('INSERT INTO slm_assessment_attempts(id,user_id,level,lesson_id,kind,status,result_json,passed) VALUES(?,?,?,?,?,?,?,?)').run(
   'a','u',1,'lesson','delayed','submitted',JSON.stringify({questions:{independent_writing:[]}}),1);
 DB.sql.prepare('INSERT INTO slm_retention_schedules(user_id,level,lesson_id,eligible_at) VALUES(?,?,?,?)').run('u',1,'lesson',0);
 DB.sql.prepare('INSERT INTO slm_curriculum_memberships VALUES(?,?,?)').run(1,'w','{}');
 const results=last=>[{word_id:'w',sections:['hanzi_translation','pinyin_hanzi',last].map(section=>({section,passed:true}))}];
 await assert.rejects(()=>persistDelayedResults(DB,'a',results('character_assembly'),1),/invalid_delayed_results/);
 assert.equal(DB.sql.prepare('SELECT status FROM slm_retention_schedules').get().status,'scheduled');
 assert.equal(await persistDelayedResults(DB,'a',results('independent_writing'),1),true);
 assert.equal(DB.sql.prepare('SELECT status FROM slm_retention_schedules').get().status,'completed');
 DB.sql.close();
});
test('curriculum comparison detects lost canonical examples and audio metadata',async()=>{
 const {validateRelease}=await import('../../../tools/validate-chai-curriculum.mjs');
 const levels=[],memberships=[],source=[];
 for(let level=1;level<=4;level++){
   const lesson_id='hsk-'+level+'-v2-lesson-001',word_ids=Array.from({length:9},(_,i)=>'w'+i);
   levels.push({level:String(level),lessons:[{lesson_id,curriculum_version:2,title:{en:'E',ru:'R',tg:'T'},word_ids}]});
   for(const word_id of word_ids){
     const payload={word_id,hanzi:'山',pinyin:'shān',meaning_en:['mountain'],meaning_ru:['гора'],meaning_tg:['кӯҳ'],
       examples_en:[{example_zh:'高山。',pinyin:'gāo shān.',example_en:'High mountain.',translation_ru:'Высокая гора.',translation_tg:'Кӯҳи баланд.'}],
       audio_reference:'synthetic-'+word_id};
     memberships.push({level,lesson_id,word_id,public_payload_json:payload});
     source.push({level,word_id,public_payload_json:structuredClone(payload)});
   }
 }
 const manifest={schema_version:2,active_curriculum_version:2,levels};
 assert.deepEqual(validateRelease(manifest,memberships,source),[]);
 memberships[0].public_payload_json.examples_en[0].translation_tg='';
 memberships[1].public_payload_json.audio_reference='changed';
 const errors=validateRelease(manifest,memberships,source);
 assert.ok(errors.includes('source_field_mismatch:1:w0:examples_en'));
 assert.ok(errors.includes('source_field_mismatch:1:w1:audio_reference'));
 assert.ok(validateRelease(manifest,memberships,source.slice(1)).includes('missing_source_word:1:w0'));
});
test('SLM certificate detail is restricted to its verified owner',async()=>{
 const {handleLearnerCourseApi}=await import('../src/courses.js');
 const DB=database();
 DB.sql.exec('CREATE TABLE slm_certificates(certificate_number TEXT,user_id TEXT,level INTEGER,issued_at INTEGER,recipient_name TEXT)');
 const number='SOY-SLM-'+'A'.repeat(32);
 DB.sql.prepare('INSERT INTO slm_certificates VALUES(?,?,?,?,?)').run(number,'owner',1,123,'Owner');
 const url=new URL('https://example.invalid/api/v1/me/certificates/'+number);
 const call= id=>handleLearnerCourseApi(new Request(url),{DB},{row:{id,verified_at:1}},url);
 assert.equal((await call('other')).status,404);
 const owner=await call('owner');assert.equal(owner.status,200);
 assert.equal((await owner.json()).certificate.certificate_number,number);
 assert.equal((await handleLearnerCourseApi(new Request(url),{DB},{row:{id:'owner',verified_at:null}},url)).status,403);
 DB.sql.close();
});
