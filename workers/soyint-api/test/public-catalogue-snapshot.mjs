import test from 'node:test';
import assert from 'node:assert/strict';
import {completeSnapshot, refreshPublicCatalogue, servePublicCatalogue} from '../src/public-catalogue-snapshot.js';

test('snapshot refresh publishes only a complete projection and serves it without D1', async () => {
  let stored;
  const snapshot={schema_version:1,as_of:new Date().toISOString(),catalog:{total:1,records:[{city:'City',province:'Province',program:{catalog_type:'language',fees:[],intakes:[]}}]}};
  const env={DB:{prepare(){return {first:async()=>({public_export:JSON.stringify(snapshot)})}}},AUDIO:{
    async put(key,body,options){stored=body;this.metadata=options.customMetadata;},async head(){return {size:stored.byteLength,customMetadata:this.metadata};},async get(){return {body:stored};}
  }};
  await refreshPublicCatalogue(env);
  const response=await servePublicCatalogue(env,new Request('https://example.test/api/v1/public-catalogue/v1'));
  const result=await response.json();
  assert.deepEqual(result.catalog.facets.cities,['City']);
  assert.equal(result.catalog.total,1);
  assert.throws(()=>completeSnapshot({...snapshot,catalog:{total:2,records:[]}}));
  env.AUDIO.head=async()=>({size:stored.byteLength,customMetadata:{sha256:'invalid'}});
  await assert.rejects(()=>refreshPublicCatalogue(env),/snapshot_readback_failed/);
});
