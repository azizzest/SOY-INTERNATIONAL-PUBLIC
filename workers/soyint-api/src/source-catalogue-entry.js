import { catalogueLocationLabels, localizeSourceRecords, localizeSourceSnapshot } from './source-catalogue-locales.js';
import base from './index.js';
import { completeSnapshot } from './public-catalogue-snapshot.js';
import { importSourceBatch, validateSourceBatch, sourceBatchDigest, sourceCatalogueRecords, rankPublicCatalogue } from './source-catalogue-v2.js';
import { readBoundedJson } from './request-body.js';

const KEY='public-catalogue/v2/source-records.json';
const headers={'content-type':'application/json','cache-control':'public, max-age=300','x-content-type-options':'nosniff'};
const reply=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store'}});
function withCors(response,request,allowed) {
  const origin=request.headers.get('origin');
  if(!origin||origin!==allowed)return response;
  const h=new Headers(response.headers);h.set('access-control-allow-origin',origin);
  h.set('access-control-allow-credentials','true');h.set('vary','Origin');
  return new Response(response.body,{status:response.status,headers:h});
}
function equal(a,b) {
  if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;
  let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;
}
export async function refreshSourceCatalogue(env) {
  const records=await sourceCatalogueRecords(env.DB);
  const body=new TextEncoder().encode(JSON.stringify({schema_version:2,as_of:new Date().toISOString(),records}));
  const hash=await crypto.subtle.digest('SHA-256',body);
  const sha=[...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');
  await env.AUDIO.put(KEY,body,{sha256:hash,httpMetadata:{contentType:'application/json'},customMetadata:{sha256:sha,schema:'2'}});
  const head=await env.AUDIO.head(KEY);
  if(!head||head.size!==body.byteLength||head.customMetadata?.sha256!==sha)throw Error('snapshot_readback_failed');
  return {records:records.length,sha256:sha};
}
export default {
  async fetch(request,env,ctx) {
    const url=new URL(request.url);
    if(url.pathname==='/api/v1/admin/source-catalogue/v2/import' && request.method==='POST') {
      const response=await (async()=>{
      if(request.headers.get('origin')!==env.ADMIN_ORIGIN)return reply({error:'forbidden'},403);
      const session=await base.fetch(new Request(new URL('/api/v1/admin/session',request.url),{headers:request.headers}),env,ctx);
      if(!session.ok)return reply({error:'authentication_required'},401);
      const current=await session.json();
      if(current.role!=='Founder'||!equal(request.headers.get('x-csrf-token'),current.csrf_token))return reply({error:'forbidden'},403);
      const {value,tooLarge}=await readBoundedJson(request,200000);
      if(!value||!['dry_run','publish'].includes(value.action))return reply({error:'invalid_request'},tooLarge?413:400);
      try {
        validateSourceBatch(value.batch);
        if(await sourceBatchDigest(value.batch)!==value.sha256)return reply({error:'digest_mismatch'},400);
        if(value.action==='dry_run')return reply({valid:true,records:value.batch.records.length});
        const result=await importSourceBatch(env.DB,value.batch,value.sha256,'founder');
        try{return reply({...result,snapshot:await refreshSourceCatalogue(env)});}
        catch{return reply({...result,snapshot:'pending'});}
      }catch{return reply({error:'invalid_or_conflicting_batch'},409);}
      })();
      return withCors(response,request,env.ADMIN_ORIGIN);
    }
    if(request.method==='GET' && url.pathname==='/api/v2/public/source-catalogue') {
      const object=await env.AUDIO.get(KEY);
      if(!object)return withCors(reply({error:'snapshot_unavailable'},503),request,env.WEB_ORIGIN);
      try{return withCors(Response.json(await localizeSourceSnapshot(await object.json()),{headers}),request,env.WEB_ORIGIN);}
      catch{return withCors(reply({error:'invalid_snapshot'},503),request,env.WEB_ORIGIN);}
    }
    if(request.method==='GET' && url.pathname==='/api/v1/public-catalogue/v1') {
      const key=new Request(new URL('/api/v1/public-catalogue/v1?source_catalogue=2&locales=1&cors='+(request.headers.get('origin')===env.WEB_ORIGIN?'web':'none'),request.url));
      const cache=globalThis.caches?.default;
      try {const hit=cache&&await cache.match(key);if(hit)return hit;}catch{}
      const legacy=await base.fetch(request,env,ctx);
      if(!legacy.ok)return legacy;
      const object=await env.AUDIO.get(KEY);
      const snapshot=await legacy.json();
      // The legacy snapshot already contains its public localized columns.
      if(object) {
        let source;
        try {source=await localizeSourceSnapshot(await object.json(),snapshot.catalog.records);}
        catch{return withCors(reply({error:'invalid_snapshot'},503),request,env.WEB_ORIGIN);}
        snapshot.catalog.records.push(...source.records);
        snapshot.source_catalogue_as_of=source.as_of;
      }
      snapshot.catalog.records=await localizeSourceRecords(snapshot.catalog.records);
      snapshot.catalog.total=snapshot.catalog.records.length;
      rankPublicCatalogue(snapshot.catalog.records);
      completeSnapshot(snapshot);
      snapshot.catalog.facets.location_labels=catalogueLocationLabels(snapshot.catalog.records);
      const response=withCors(Response.json(snapshot,{headers}),request,env.WEB_ORIGIN);
      try{if(cache)await cache.put(key,response.clone());}catch{}
      return response;
    }
    return base.fetch(request,env,ctx);
  },
  scheduled(event,env,ctx){return base.scheduled(event,env,ctx);}
};
