import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {validateSourceBatch,sourceBatchDigest,importSourceBatch,sourceCatalogueRecords,rankPublicCatalogue} from '../src/source-catalogue-v2.js';
import { batch } from './source-catalogue-v2-fixture.mjs';
function database(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(readFileSync(new URL('../migrations/0057_source_catalogue_v2.sql',import.meta.url),'utf8'));
 const prepare=q=>({bind(...args){return {q,args,first:async()=>sql.prepare(q).get(...args)};},
   all:async()=>({results:sql.prepare(q).all()}),first:async()=>sql.prepare(q).get()});
 return {sql,prepare,async batch(statements){sql.exec('BEGIN');try{for(const {q,args} of statements)sql.prepare(q).run(...args);sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}}};
}
test('source catalogue imports independently, replays, and rejects conflicts atomically',async()=>{
 const db=database();validateSourceBatch(batch);const digest=await sourceBatchDigest(batch);
 assert.deepEqual(await importSourceBatch(db,batch,digest,'founder'),{replayed:false,records:7});
 assert.equal((await importSourceBatch(db,batch,digest,'founder')).replayed,true);
 const records=await sourceCatalogueRecords(db);
 assert.equal(records.length,7);assert.equal(new Set(records.map(r=>r.public_id)).size,6);
 assert.ok(records.every(r=>r.listing_kind==='informational'&&!r.program.program_ref));
 const conflict=structuredClone(batch);conflict.batch_id='conflicting-batch';conflict.records[0].title='Changed title';
 await assert.rejects(()=>importSourceBatch(db,conflict,sourceBatchDigest(conflict),'founder'));
 const hash=await sourceBatchDigest(conflict);
 await assert.rejects(()=>importSourceBatch(db,conflict,hash,'founder'));
 assert.equal((await sourceCatalogueRecords(db)).length,7);
});
test('rejects non-official links and unsupported application claims',()=>{
 const bad=structuredClone(batch);bad.records[0].sources=['https://example.com/'];assert.throws(()=>validateSourceBatch(bad));
 const claim=structuredClone(batch);claim.records[0].listing_kind='confirmed_application';assert.throws(()=>validateSourceBatch(claim));
});

test('recommended order uses completeness then explicitly comparable annual tuition',()=>{
 const r=(id,score,amount,period)=>({public_id:id,completeness:{score},program:{soy_program_code:id,fees:[{fee_type:'tuition',currency:'CNY',presence_status:'specified',amount,fee_period:period}]}});
 const records=[r('semester',90,1000,'semester'),r('costly',90,9000,'year'),r('best',95,10000,'year'),r('cheap',90,5000,'year')];
 assert.deepEqual(rankPublicCatalogue(records).map(x=>x.public_id),['best','cheap','costly','semester']);
});

test('unpublished source programmes never enter the localized public projection',async()=>{
 const db=database();
 await importSourceBatch(db,batch,await sourceBatchDigest(batch),'founder');
 db.sql.prepare('UPDATE source_catalogue_v2_programmes SET published=0 WHERE id=?').run(batch.records[0].id);
 const records=await sourceCatalogueRecords(db);
 assert.equal(records.length,6);
 assert.ok(records.every(record=>record.program.soy_program_code!==batch.records[0].id));
});
