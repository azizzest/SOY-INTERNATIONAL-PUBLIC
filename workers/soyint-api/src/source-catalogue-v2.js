import { localizeSourceRecords } from './source-catalogue-locales.js';
const idPattern=/^source-v2-[a-z0-9][a-z0-9-]{2,90}$/;
const batchPattern=/^[a-z0-9][a-z0-9-]{2,90}$/;
const hex=/^[a-f0-9]{64}$/;
const types=new Set(['language','foundation','1+4','bachelor','master','phd']);
const exact=(o,keys)=>o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).every(k=>keys.includes(k));
const text=(s,n=250)=>typeof s==='string' && s.trim()===s && s.length>0 && s.length<=n;
const source=s=>{try { const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash && /(?:^|\.)edu\.cn$/.test(u.hostname); } catch{return false;}};
const urls=a=>Array.isArray(a)&&a.length>0&&a.length<=8&&a.every(source);
export function validateSourceBatch(batch) {
  if (!exact(batch,['schema_version','batch_id','source_artifact_sha256','records']) || batch.schema_version!==2
    || !batchPattern.test(batch.batch_id||'') || !hex.test(batch.source_artifact_sha256||'')
    || !Array.isArray(batch.records)||!batch.records.length||batch.records.length>20) throw Error('invalid_batch');
  const ids=new Set(), institutions=new Map();
  for (const r of batch.records) {
    if (!exact(r,['id','revision','institution_id','institution_name','city','province','country','title','catalog_type','listing_kind','sources','facts','fees','application'])
      || !idPattern.test(r.id||'')||!idPattern.test(r.institution_id||'')||ids.has(r.id)
      || !Number.isSafeInteger(r.revision)||r.revision<1||r.revision>100000
      || ![r.institution_name,r.city,r.province,r.country,r.title].every(s=>text(s))
      || !types.has(r.catalog_type)||!['informational','confirmed_application'].includes(r.listing_kind)||!urls(r.sources)
      || !Array.isArray(r.facts)||!r.facts.length||r.facts.length>40) throw Error('invalid_record');
    if(r.listing_kind==='confirmed_application') {
      const a=r.application;
      if(!exact(a,['url','deadline','verified_at'])||!source(a.url)||!r.sources.includes(a.url)
        || !/^\d{4}-\d{2}-\d{2}$/.test(a.deadline||'')||!Number.isFinite(Date.parse(a.deadline))
        || !Number.isFinite(Date.parse(a.verified_at))||Date.parse(a.verified_at)>Date.now()) throw Error('invalid_application');
    } else if(r.application!=null) throw Error('unexpected_application');
    if(!Array.isArray(r.fees)||r.fees.length>12) throw Error('invalid_fees');
    for(const f of r.fees) if(!exact(f,['amount','type','period','source_url'])
      || !Number.isFinite(f.amount)||f.amount<0||f.amount>10000000||!['tuition','application','insurance'].includes(f.type)
      || !(f.type==='tuition'?['semester','year'].includes(f.period):f.period==='')
      || !source(f.source_url)||!r.sources.includes(f.source_url)) throw Error('invalid_fee');
    ids.add(r.id);
    const profile=JSON.stringify([r.institution_name,r.city,r.province,r.country]);
    if(institutions.has(r.institution_id)&&institutions.get(r.institution_id)!==profile) throw Error('institution_conflict');
    institutions.set(r.institution_id,profile);
    for(const f of r.facts) if(!exact(f,['field','text','source_urls'])||!text(f.field,80)||!text(f.text,2000)||!urls(f.source_urls)
      || !f.source_urls.every(s=>r.sources.includes(s))) throw Error('invalid_fact');
  }
  return batch;
}
export async function sourceBatchDigest(batch) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(batch)));
  return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
// Statements are committed together. Triggers protect existing identities from reassignment.
export async function importSourceBatch(db,batch,digest,actor) {
  validateSourceBatch(batch);
  if(!hex.test(digest||'')||await sourceBatchDigest(batch)!==digest||!text(actor,120)) throw Error('digest_mismatch');
  const old=await db.prepare('SELECT payload_sha256 FROM source_catalogue_v2_batches WHERE id=?').bind(batch.batch_id).first();
  if(old) {if(old.payload_sha256!==digest) throw Error('batch_conflict');return {replayed:true,records:batch.records.length};}
  const statements=[], seen=new Set();
  for(const r of batch.records) {
    const profile=JSON.stringify({name:r.institution_name,city:r.city,province:r.province,country:r.country});
    if(!seen.has(r.institution_id)) {
      seen.add(r.institution_id);
      statements.push(db.prepare('INSERT INTO source_catalogue_v2_institutions(id,profile_json,revision) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET profile_json=excluded.profile_json,revision=excluded.revision WHERE excluded.revision>revision').bind(r.institution_id,profile,r.revision));
    }
    statements.push(db.prepare('INSERT INTO source_catalogue_v2_programmes(id,institution_id,record_json,revision,published) VALUES(?,?,?,?,1) ON CONFLICT(id) DO UPDATE SET record_json=excluded.record_json,revision=excluded.revision,published=1 WHERE excluded.revision>revision').bind(r.id,r.institution_id,JSON.stringify({...r,source_artifact_sha256:batch.source_artifact_sha256}),r.revision));
  }
  statements.push(db.prepare('INSERT INTO source_catalogue_v2_batches(id,payload_sha256,imported_by,imported_at) VALUES(?,?,?,?)').bind(batch.batch_id,digest,actor,new Date().toISOString()));
  await db.batch(statements);
  return {replayed:false,records:batch.records.length};
}
export async function sourceCatalogueRecords(db) {
  const result=await db.prepare('SELECT p.record_json FROM source_catalogue_v2_programmes p WHERE p.published=1 ORDER BY p.institution_id,p.id').all();
  const rows=(result.results||[]).map(x=>JSON.parse(x.record_json));
  const byInstitution=new Map();
  for(const r of rows) {
    const fields=new Set(r.facts.map(f=>f.field));
    const has=(...terms)=>[...fields].some(f=>terms.some(term=>f.includes(term)));
    const fee=type=>(r.fees||[]).some(f=>f.type===type);
    const score=40
      +(fee('application')||has('application_fee')?10:0)
      +(fee('tuition')||has('tuition')?15:0)
      +(has('requirement','materials')?15:0)
      +(has('deadline','window','dates','schedule')?10:0)
      +(has('duration','structure','track','programme')?10:0);
    byInstitution.set(r.institution_id,Math.max(byInstitution.get(r.institution_id)||0,score));
  }
  const benchmark=Math.max(1,...byInstitution.values());
  return localizeSourceRecords(rows.filter(r=>100*byInstitution.get(r.institution_id)/benchmark>=50).map(r=>({public_id:r.institution_id,
    listing_kind:r.listing_kind==='confirmed_application' && Date.parse(r.application.deadline+'T23:59:59+08:00')>Date.now() ? 'confirmed_application':'informational',
    application_url:r.listing_kind==='confirmed_application' && Date.parse(r.application.deadline+'T23:59:59+08:00')>Date.now() ? r.application.url:null,
    source_urls:r.sources,source_facts:r.facts.map(f=>({field:f.field,text:f.text,source_urls:f.source_urls})),
    completeness:{score:Math.round(100*byInstitution.get(r.institution_id)/benchmark)},
    university_name:{en:r.institution_name},city:r.city,province:r.province,country:r.country,
    program:{program_ref:null,soy_program_code:r.id,offer_status:'Available',name:{en:r.title},
      catalog_type:r.catalog_type,degree_level:'',majors:[],academic_fields:[],languages:[],duration:null,fees:r.fees.map(f=>({fee_type:f.type,presence_status:'specified',amount:f.amount,currency:'CNY',
        fee_period:f.period,annual_tuition_cny:f.type==='tuition'&&f.period==='year'?f.amount:null,conditions:[]})),intakes:[],requirements:[]}})));
}

// Only explicitly annual CNY prices are comparable across programmes.
export function rankPublicCatalogue(records) {
  const annual=r=>{
    const values=(r.program?.fees||[]).filter(f=>f.fee_type==='tuition'&&f.currency==='CNY'&&f.presence_status==='specified')
      .map(f=>f.annual_tuition_cny??(['year','annual','per_year','academic_year'].includes(f.fee_period)?f.amount:null))
      .filter(v=>typeof v==='number'&&Number.isFinite(v));
    return values.length&&new Set(values).size===1?values[0]:null;
  };
  return records.sort((a,b)=>{
    const score=(Number(b.completeness?.score)||0)-(Number(a.completeness?.score)||0);
    if(score)return score;
    const x=annual(a),y=annual(b);
    if(x===null&&y!==null)return 1;if(y===null&&x!==null)return -1;
    return (x!==null&&y!==null?x-y:0)||String(a.public_id).localeCompare(String(b.public_id))
      ||String(a.program?.soy_program_code).localeCompare(String(b.program?.soy_program_code));
  });
}
