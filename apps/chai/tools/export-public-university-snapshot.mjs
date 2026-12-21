import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {decodeUniversityCatalogV1} from '../src/features/universities/schema.mjs';

const forbidden=/^(?:private|supplier|partner|personal|personalized|learner|user|email|session|csrf|credential|application|favorite|profile|token|secret|wholesale|internal_id|applicant)(?:_|$)/i;
const uniqueSorted=values=>[...new Set(values.map(value=>String(value||'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
function comparableTuition(program) {
 const factors={year:1,annual:1,per_year:1,academic_year:1,semester:2,per_semester:2,term:2,month:12,monthly:12,per_month:12};
 const amounts=[...new Set((program.fees||[]).filter(f=>f.fee_type==='tuition'&&f.presence_status==='specified'&&f.currency==='CNY')
  .map(f=>Number(f.amount)*factors[String(f.fee_period||'').toLowerCase()]).filter(Number.isFinite))];
 return amounts.length===1?amounts[0]:null;
}
function publicFacets(records) {
 const programs=records.map(record=>record.program);
 const annualFees=programs.flatMap(program=>program.fees||[]).filter(fee=>fee.fee_type==='tuition'&&fee.presence_status==='specified'&&fee.currency==='CNY'&&['year','annual','per_year','academic_year'].includes(String(fee.fee_period||'').toLowerCase())).map(fee=>Number(fee.amount)).filter(Number.isFinite);
 return {
  provinces:uniqueSorted(records.map(record=>record.province)),
  cities:uniqueSorted(records.map(record=>record.city)),
  program_types:uniqueSorted(programs.map(program=>program.catalog_type)),
  majors:uniqueSorted(programs.filter(program=>['bachelor','master','phd','1+4'].includes(program.catalog_type)).flatMap(program=>program.majors||[])),
  languages:uniqueSorted(programs.filter(program=>['bachelor','master','phd'].includes(program.catalog_type)).flatMap(program=>program.languages||[])),
  intakes:uniqueSorted(programs.flatMap(program=>(program.intakes||[]).filter(intake=>['open','upcoming'].includes(intake.availability_status)&&!intake.expired).flatMap(intake=>[intake.intake_label,intake.intake_start]))),
  annual_tuition_cny:{min:annualFees.length?Math.min(...annualFees):null,max:annualFees.length?Math.max(...annualFees):null},
 };
}
function rejectSensitive(value,path='$') {
 if(Array.isArray(value)) return value.forEach((item,i)=>rejectSensitive(item,`${path}[${i}]`));
 if(!value||typeof value!=='object') return;
 for(const [key,child] of Object.entries(value)) {
  if(key !== 'application_deadline' && forbidden.test(key)) throw new TypeError(`Non-public field at ${path}.${key}`);
  rejectSensitive(child,`${path}.${key}`);
 }
}
export function buildSnapshot(input) {
 if(!input||Object.keys(input).some(k=>!['schema_version','source_version','as_of','catalog'].includes(k))||input.schema_version!==1||typeof input.source_version!=='string'||!input.source_version.trim()||typeof input.as_of!=='string'||!Number.isFinite(Date.parse(input.as_of))||!input.catalog) throw new TypeError('Expected versioned public catalogue export');
 rejectSensitive(input.catalog);
 const catalog=decodeUniversityCatalogV1(input.catalog);
 if(catalog.records.length!==catalog.total||catalog.next_cursor!==null) throw new TypeError('Export must contain the complete public catalogue');
 const scores=new Map(input.catalog.records.map(record=>[`${record.public_id}\0${record.program?.program_ref}`,Number(record.completeness?.score)||0]));
 const score=record=>scores.get(`${record.public_id}\0${record.program.program_ref}`)||0;
 catalog.records.sort((a,b)=>{
  const byScore=score(b)-score(a); if(byScore) return byScore;
  const ap=comparableTuition(a.program),bp=comparableTuition(b.program);
  if(ap===null&&bp!==null)return 1;if(bp===null&&ap!==null)return -1;
  return (ap!==null&&bp!==null?ap-bp:0)||a.public_id.localeCompare(b.public_id)||String(a.program.program_ref).localeCompare(String(b.program.program_ref));
 });
 catalog.records=catalog.records.map(({personalized_match,...record})=>record);
 delete catalog.recommendation_notice;
 catalog.facets=publicFacets(catalog.records);
 const bytes=Buffer.from(JSON.stringify({schema_version:1,source_version:input.source_version,as_of:input.as_of,catalog}));
 const compressed=gzipSync(bytes,{level:9});
 return {bytes,compressed,metadata:{schema_version:1,source_version:input.source_version,as_of:input.as_of,sha256:createHash('sha256').update(bytes).digest('hex'),gzip_sha256:createHash('sha256').update(compressed).digest('hex'),record_count:catalog.total}};
}
if(process.argv[1]?.endsWith('export-public-university-snapshot.mjs')) {
 const [source,destination='public/catalogue']=process.argv.slice(2);
 if(!source) throw new Error('Usage: node tools/export-public-university-snapshot.mjs public-export.json [output-dir]');
 const input=JSON.parse(await readFile(source,'utf8'));
 const rows=Array.isArray(input)?input:input?.result;
 const exported=Array.isArray(rows)&&rows.length===1?rows[0]?.results?.[0]?.public_export:null;
 const result=buildSnapshot(typeof exported==='string'?JSON.parse(exported):input),out=resolve(destination);
 await mkdir(out,{recursive:true});
 // Keep the asset as JSON so Pages can negotiate Brotli or gzip per client.
 await writeFile(resolve(out,'universities-v1.json'),result.bytes,{flag:'wx'});
 await writeFile(resolve(out,'universities-v1.metadata.json'),JSON.stringify(result.metadata,null,2)+'\n',{flag:'wx'});
}
