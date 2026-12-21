const {Miniflare,convertV4MiniflareOptions}=require(process.env.MINIFLARE_PATH || 'miniflare');
const {DatabaseSync}=require('node:sqlite'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
(async()=>{
 const {handleSlmApi}=await import(root+'/src/slm.js');
 const {WRITING_ASSETS}=await import(root+'/src/writing-assets.generated.js');
 const local=new DatabaseSync(':memory:');
 for(const f of fs.readdirSync(root+'/migrations').filter(x=>/^\d{4}.*\.sql$/.test(x)).sort())local.exec(fs.readFileSync(root+'/migrations/'+f,'utf8'));
 const schema=local.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END").all().map(x=>x.sql);
 local.close();
 const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:'export default {fetch(){return new Response("ok")}}',d1Databases:['DB']}));
 try{
  const db=await mf.getD1Database('DB');
  for(let i=0;i<schema.length;i+=50)await db.batch(schema.slice(i,i+50).map(s=>db.prepare(s)));
  const run=(s,...a)=>db.prepare(s).bind(...a).run();
  await run("INSERT INTO users(id,email,password_hash,password_salt,verified_at,created_at,updated_at) VALUES('synthetic','synthetic@example.invalid','x','x',1,1,1)");
  await run("INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(1,'lesson-test',0,'Test','Test','Test')");
  for(let i=0;i<3;i++){
   const w='WORD-'+String(i+1).padStart(6,'0');
   await run('INSERT INTO slm_vocabulary VALUES(?,?)',w,JSON.stringify({hanzi:'三'}));
   await run('INSERT INTO slm_curriculum_memberships VALUES(1,?,?,?)',w,i,JSON.stringify({hanzi:'三'}));
   await run('INSERT INTO slm_lesson_words VALUES(1,?,?,?)','lesson-test',w,i);
  }
  const metrics={};
  function record(sql,r){const m=metrics[sql]??={calls:0,reads:0,writes:0};m.calls++;m.reads+=r.meta?.rows_read||0;m.writes+=r.meta?.rows_written||0;return r;}
  const wrapped={prepare(sql){let args=[];const stmt={bind(...a){args=a;return stmt},async all(){return record(sql,await db.prepare(sql).bind(...args).all())},async run(){return record(sql,await db.prepare(sql).bind(...args).run())},async first(col){const r=record(sql,await db.prepare(sql).bind(...args).all());return col?r.results[0]?.[col]??null:r.results[0]??null}};return stmt},async batch(stmts){throw Error('unexpected batch')}};
  // D1 batch retains per-statement metadata.
  wrapped.batch=async stmts=>Promise.all(stmts.map(s=>s.all()));
  const current={row:{id:'synthetic',verified_at:1,hsk_level:1,csrf_token:'synthetic-token'}};
  const statuses={};
  async function request(route,method='GET',body){
   const url=new URL('https://example.invalid/api/v1/slm/'+route);
   const req=new Request(url,{method,headers:{'X-CSRF-Token':'synthetic-token','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
   const res=await handleSlmApi(req,{DB:wrapped},current,url);const json=await res.json();
   statuses[route.split('?')[0]]=(statuses[route.split('?')[0]]||0)+1;
   if(res.status>=400)throw Error(route+' '+res.status+' '+JSON.stringify(json));return json;
  }
  await request('progress/summary?level=1');await request('sessions');
  const base={level:1,client_key:'synthetic-session',lesson_id:'lesson-test',section:'hanzi_translation',answers:[]};
  let session=await request('sessions','PUT',{...base,current_word_id:'WORD-000001',question_position:0,expected_revision:0});
  const id=session.id;
  await request('writing-practice?session_id='+id+'&word_id=WORD-000001');
  const clamp=n=>Math.min(1000,Math.max(0,Math.round(n)));
  function cells(variation){return [WRITING_ASSETS['三'].medians.map(stroke=>stroke.map(([x,y],i)=>[clamp(x/1024*1000+variation+variation/3*Math.sin(i*1.3)),clamp((900-y)/1024*1000-variation+variation/3*Math.cos(i*1.3))]))]}
  for(let i=0;i<3;i++){
   const word='WORD-'+String(i+1).padStart(6,'0');
   await request('progress','PUT',{level:1,word_id:word,state:'LEARNING',expected_revision:0});
   for(let j=0;j<3;j++){
    const result=await request('writing-practice','POST',{level:1,session_id:id,word_id:word,mode:'guided',idempotency_key:'synthetic-'+i+'-'+j,cells:cells(j*12)});
    if(result.grade?.outcome!=='passed')throw Error('grade '+JSON.stringify(result.grade));
   }
   if(i<2){
    const next='WORD-'+String(i+2).padStart(6,'0');
    await request('writing-practice?session_id='+id+'&word_id='+next);
    await request('sessions','PUT',{...base,current_word_id:next,question_position:i+1,expected_revision:i+1});
   }
  }
  await request('writing-practice?session_id='+id+'&word_id=WORD-000003');await request('progress/summary?level=1');
  let total={calls:0,reads:0,writes:0};for(const m of Object.values(metrics))for(const k of Object.keys(total))total[k]+=m[k];
  const expensive=Object.entries(metrics).sort((a,b)=>b[1].reads-a[1].reads).slice(0,6).map(([sql,m])=>({...m,sql:sql.replace(/\s+/g,' ').slice(0,150)}));
  console.log(JSON.stringify({scope:'local synthetic 3-word guided lesson, 9 handwriting attempts; excludes authentication middleware and other product activity',total,statuses,expensive},null,2));
 }finally{await mf.dispose()}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
