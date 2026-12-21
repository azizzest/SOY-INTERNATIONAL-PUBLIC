import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {buildSnapshot} from './export-public-university-snapshot.mjs';
import {decodePublicSnapshot} from '../src/features/universities/public-snapshot.mjs';
const record={public_id:'UNI-PUBLIC-1',university_name:{en:'Example University'},city:'Qingdao',province:'Shandong',country:'China',program:{program_ref:'PROGRAM-1',soy_program_code:'SY-PUBLIC-1',offer_status:'Available',name:{en:'Chinese language'},catalog_type:'language',degree_level:'',majors:[],academic_fields:[],languages:['Chinese'],duration:null,fees:[],intakes:[{intake_label:'Spring 2027',intake_start:'2027-03',application_deadline:'2027-01-31',availability_status:'upcoming'}],requirements:[],photo_url:null,photo_image_kind:null}};
const base={schema_version:1,source_version:'release-12',as_of:'2026-12-16T00:00:00Z',catalog:{records:[record],total:1,cursor:0,limit:100,next_cursor:null,facets:{}}};
test('builds a complete versioned compressed public snapshot',()=>{
 const result=buildSnapshot(base);
 const decoded=JSON.parse(gunzipSync(result.compressed));
 assert.equal(decoded.source_version,base.source_version); assert.equal(decoded.catalog.total,1);
 assert.equal(decoded.catalog.records[0].program.intakes[0].application_deadline,'2027-01-31');
 assert.equal('personalized_match' in decoded.catalog.records[0],false);
 assert.equal('recommendation_notice' in decoded.catalog,false);
 assert.equal(result.metadata.record_count,1); assert.equal(result.metadata.gzip_sha256.length,64);
});
test('orders by completeness then comparable tuition',()=>{
 const offer=(id,score,amount)=>({...record,public_id:id,completeness:{score},program:{...record.program,program_ref:id,fees:[{fee_type:'tuition',presence_status:'specified',currency:'CNY',fee_period:'year',amount}]}});
 const result=buildSnapshot({...base,catalog:{...base.catalog,total:3,records:[offer('C',80,9000),offer('B',90,12000),offer('A',80,8000)]}});
 assert.deepEqual(JSON.parse(result.bytes).catalog.records.map(r=>r.public_id),['B','A','C']);
});
test('rejects incomplete pages and sensitive catalogue fields',()=>{
 assert.throws(()=>buildSnapshot({...base,catalog:{...base.catalog,next_cursor:100}}));
 for(const key of ['supplier_reported_json','personalized_match','user_email','partner_secret','application_history']) assert.throws(()=>buildSnapshot({...base,catalog:{...base.catalog,[key]:'x'}}));
});
test('published snapshot matches its manifest and contains only public records',()=>{
 const raw=readFileSync(new URL('../public/catalogue/universities-v1.json',import.meta.url));
 const manifest=JSON.parse(readFileSync(new URL('../public/catalogue/universities-v1.metadata.json',import.meta.url),'utf8'));
 const payload=JSON.parse(raw), catalog=decodePublicSnapshot(payload);
 assert.equal(createHash('sha256').update(raw).digest('hex'),manifest.sha256);
 assert.equal(catalog.total,manifest.record_count); assert.ok(catalog.total>0);
 assert.ok(payload.catalog.records.every(record=>!('personalized_match' in record)));
});
