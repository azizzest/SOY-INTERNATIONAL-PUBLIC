import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WRITING_ASSETS } from '../src/writing-assets.generated.js';
import { digest, fetch as workerFetch } from '../src/index.js';

class Statement {
  constructor(db,sql,args=[]){Object.assign(this,{db,sql,args});}
  bind(...args){return new Statement(this.db,this.sql,args);}
  first(){return this.db.sqlite.prepare(this.sql).get(...this.args)||null;}
  all(){return {results:this.db.sqlite.prepare(this.sql).all(...this.args)};}
  run(){const result=this.db.sqlite.prepare(this.sql).run(...this.args);return {meta:{changes:Number(result.changes)}};}
}
class StagingD1 {
  constructor(){
    this.sqlite=new DatabaseSync(':memory:');
    this.sqlite.exec('PRAGMA foreign_keys=ON');
    for(const file of readdirSync(resolve('migrations')).filter(f=>/^\d+.*\.sql$/.test(f)).sort())
      this.sqlite.exec(readFileSync(resolve('migrations',file),'utf8'));
  }
  prepare(sql){return new Statement(this,sql);}
  batch(items){this.sqlite.exec('BEGIN');try{const out=items.map(i=>i.run());this.sqlite.exec('COMMIT');return out;}catch(e){this.sqlite.exec('ROLLBACK');throw e;}}
}
function drawing(characters,offset=0){
  return [...characters].map(char=>WRITING_ASSETS[char].medians.map(stroke=>{
    const step=Math.max(1,Math.ceil(stroke.length/35));
    return stroke.filter((_,i)=>i%step===0).slice(0,40).map(([x,y])=>[
      Math.max(0,Math.min(1000,Math.round(x/1024*1000)+offset)),
      Math.max(0,Math.min(1000,Math.round((900-y)/1024*1000)))
    ]);
  }));
}
const catalog=JSON.parse(readFileSync(resolve('../../apps/chai/src/features/learning/data/slm-lessons-public.json'),'utf8'));
const publicRecords=level=>new Map(JSON.parse(readFileSync(resolve('../../apps/chai/public/curriculum/v1/hsk-'+level+'.json'),'utf8')).records.map(row=>[row.word_id,row]));

test('isolated staging: HSK 1–4 verified progression, replay rejection, exams and certificates',async()=>{
  const DB=new StagingD1(),db=DB.sqlite,at=Math.floor(Date.now()/1000),user='staging-progression-owner';
  const token='synthetic-staging-session',csrf='synthetic-staging-csrf',origin='https://staging.example.invalid';
  const env={DB,WEB_ORIGIN:origin,REGISTRATION_ENABLED:'false',LEGAL_APPROVED:'false',
    RATE_LIMIT_SECRET:'synthetic-staging-only',SLM_PRACTICE_ASSESSMENT_ELIGIBILITY:'true',
    SLM_NON_REPLAYABLE_PROGRESS_ENABLED:'true'};
  db.prepare('INSERT INTO users(id,email,password_hash,password_salt,hsk_level,verified_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(user,'staging@example.invalid','synthetic','synthetic',4,at,at,at);
  db.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES(?,?,?,?,?,?)')
    .run(await digest(token),user,csrf,at+86400*30,at,at);
  async function call(path,method='GET',body){
    return workerFetch(new Request(origin+path,{method,headers:{Origin:origin,'Sec-Fetch-Site':'same-origin',
      Cookie:'soyint_session='+token,'X-CSRF-Token':csrf,...(body?{'Content-Type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{})}),env);
  }
  async function expect(path,method,body,status){
    const response=await call(path,method,body);
    const data=await response.json();assert.equal(response.status,status,JSON.stringify({path,status:response.status,error:data.error}));
    return data;
  }
  // Isolate the synthetic lesson universe from migration seed lessons.
  db.exec('DELETE FROM slm_lesson_words; DELETE FROM slm_lessons; DELETE FROM slm_curriculum_memberships');
  const clock=Date.now;
  try {
    for(let level=1;level<=4;level++){
      const records=publicRecords(level);
      const canonical=catalog.levels.find(entry=>Number(entry.level)===level).lessons.find(item=>
        item.word_ids.length>=10 && item.word_ids.slice(0,10).every(id=>
          records.has(id) && [...records.get(id).hanzi].every(char=>WRITING_ASSETS[char])));
      assert.ok(canonical,'canonical lesson with writing references');
      const lesson=canonical.lesson_id,words=[];
      db.prepare('INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(?,?,0,?,?,?)')
        .run(level,lesson,canonical.title.en,canonical.title.ru,canonical.title.tg);
      for(const [i,word] of canonical.word_ids.slice(0,10).entries()){
        const record=records.get(word),char=record.hanzi,payload=JSON.stringify(record);
        db.prepare('INSERT OR IGNORE INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)').run(word,payload);
        db.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal,public_payload_json) VALUES(?,?,?,?)').run(level,word,i,payload);
        db.prepare('INSERT INTO slm_lesson_words(level,lesson_id,word_id,ordinal) VALUES(?,?,?,?)').run(level,lesson,word,i);
        words.push({char,word});
      }
      const sessionBase={client_key:'staging-session-'+level,level,lesson_id:lesson,answers:[]};
      const session=await expect('/api/v1/slm/sessions','PUT',{...sessionBase,current_word_id:words[0].word,question_position:0,expected_revision:0},200);
      let revision=1;
      await expect('/api/v1/slm/assessments','POST',{level,lesson_id:lesson,kind:'initial',idempotency_key:'early-initial-'+level},409);
      for(let i=0;i<words.length;i++){
        const {word,char}=words[i];
        for(let n=0;n<3;n++){
          const body={level,session_id:session.id,word_id:word,mode:'guided',idempotency_key:'stage-'+level+'-'+i+'-'+n,cells:drawing(char,[0,20,-20][n])};
          const challenge=await expect('/api/v1/slm/writing-practice','POST',{...body,action:'challenge'},200);
          const receipt=await expect('/api/v1/slm/writing-practice','POST',{...body,...challenge},201);
          assert.equal(receipt.grade.outcome,'passed');assert.equal(receipt.receipt.guided,n+1);
          if(n===0){
            const repeated=await expect('/api/v1/slm/writing-practice','POST',{...body,...challenge},200);
            assert.equal(repeated.duplicate,true);
            const copy={...body,idempotency_key:'copy-'+level+'-'+i};
            const fresh=await expect('/api/v1/slm/writing-practice','POST',{...copy,action:'challenge'},200);
            const rejected=await expect('/api/v1/slm/writing-practice','POST',{...copy,...fresh},409);
            assert.equal(rejected.error,'writing_trace_reused');
          }
        }
        const last=i===words.length-1;
        await expect('/api/v1/slm/sessions','PUT',{...sessionBase,current_word_id:words[last?i:i+1].word,
          question_position:last?i:i+1,expected_revision:revision++,answers:last?[{phase:'complete'}]:[]},200);
      }
      async function assessment(kind){
        const attempt=await expect('/api/v1/slm/assessments','POST',{level,lesson_id:lesson,kind,language:'en',idempotency_key:kind+'-stage-'+level},201);
        let revision=attempt.revision;
        const data=JSON.parse(db.prepare('SELECT result_json FROM slm_assessment_attempts WHERE id=?').get(attempt.attempt_id).result_json);
        for(const [section,questions] of Object.entries(data.questions))for(const q of questions){
          const answer=section==='independent_writing'?{cells:drawing(q.hanzi)}:q.answer;
          await expect('/api/v1/slm/assessment','PUT',{attempt_id:attempt.attempt_id,expected_revision:revision++,section,word_id:q.word_id,answer},200);
        }
        const result=await expect('/api/v1/slm/assessment/submit','POST',{attempt_id:attempt.attempt_id},200);
        assert.equal(result.passed,true);return result;
      }
      const initial=await assessment('initial');
      await expect('/api/v1/slm/assessments','POST',{level,lesson_id:lesson,kind:'delayed',idempotency_key:'early-delayed-'+level},403);
      Date.now=()=> (initial.next_review_at+1)*1000;
      try{await assessment('delayed');}finally{Date.now=clock;}
      const exam=await expect('/api/v1/slm/final-exams','POST',{level,language:'en',idempotency_key:'final-stage-'+level},201);
      let examRevision=exam.revision;
      const snapshot=JSON.parse(db.prepare('SELECT result_json FROM slm_final_exams WHERE id=?').get(exam.attempt_id).result_json);
      for(const [section,questions] of Object.entries(snapshot.questions))for(const q of questions){
        const answer=section==='independent_writing'?{cells:drawing(q.hanzi)}:q.answer;
        await expect('/api/v1/slm/final-exams/answer','PUT',{attempt_id:exam.attempt_id,expected_revision:examRevision++,section,word_id:q.word_id,answer},200);
      }
      const result=await expect('/api/v1/slm/final-exams/submit','POST',{attempt_id:exam.attempt_id},200);
      assert.equal(result.result.passed,true);
      const cert=await expect('/api/v1/slm/certificates','POST',{exam_id:exam.attempt_id,first_name:'Test',last_name:'Learner',confirm:true},201);
      assert.equal(cert.certificate.level,level);
      const duplicate=await expect('/api/v1/slm/certificates','POST',{exam_id:exam.attempt_id,first_name:'Test',last_name:'Learner',confirm:true},200);
      assert.equal(duplicate.certificate.id,cert.certificate.id);
    }
  } finally {Date.now=clock;db.close();}
});
