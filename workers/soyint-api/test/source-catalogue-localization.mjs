import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogueLocationLabels,localizeSourceRecords,localizeSourceSnapshot} from '../src/source-catalogue-locales.js';
import worker from '../src/source-catalogue-entry.js';

const record={public_id:'university-1',university_name:{en:'Example University'},city:'Example City',
  province:'Example Province',country:'China',listing_kind:'informational',application_url:null,
  program:{soy_program_code:'code-1',program_ref:'ref-1',name:{en:'Example programme'},fees:[]},
  source_facts:[{field:'duration',text:'Two years'}]};
const publicRecord={...record,university_name:{en:'Example University',ru:'Университет',tj:'Донишгоҳ'},
  location_i18n:{country:{en:'China',ru:'Китай',tj:'Чин'}},
  program:{...record.program,name:{en:'Example programme',ru:'Программа',tj:'Барнома'}},
  source_facts:[{field:'duration',text:'Two years',text_i18n:{en:'Two years',ru:'Два года',tj:'Ду сол'}}]};
test('reuses public translations only for exact identities and source text',async()=>{
  const input=structuredClone(record);
  const [result]=await localizeSourceRecords([input],[publicRecord]);
  assert.deepEqual(input,record);
  assert.equal(result.university_name.tj,'Донишгоҳ');
  assert.equal(result.program.name.ru,'Программа');
  assert.equal(result.source_facts[0].text_i18n.tj,'Ду сол');
  assert.equal(result.program.program_ref,'ref-1');
  assert.equal(result.program.soy_program_code,'code-1');
  assert.equal(result.listing_kind,'informational');
  assert.equal(catalogueLocationLabels([result]).China.tj,'Чин');
  const changed={...record,public_id:'different',program:{...record.program,soy_program_code:'different'}};
  const [unmatched]=await localizeSourceRecords([changed],[publicRecord]);
  assert.deepEqual(unmatched.university_name,record.university_name);
  assert.deepEqual(unmatched.program.name,record.program.name);
  assert.equal(unmatched.source_facts[0].text_i18n,undefined);
  const [stale]=await localizeSourceRecords([{...record,program:{...record.program,name:{en:'Changed'}},
    source_facts:[{field:'duration',text:'Changed'}]}],[publicRecord]);
  assert.deepEqual(stale.program.name,{en:'Changed'});
  assert.equal(stale.source_facts[0].text_i18n,undefined);
});
test('does not replace existing public translations or expose extra locale keys',async()=>{
  const [result]=await localizeSourceRecords([{...record,university_name:{en:'Example University',ru:'Existing'}}],
    [{...publicRecord,university_name:{...publicRecord.university_name,private:'SECRET'}}]);
  assert.equal(result.university_name.ru,'Existing');
  assert.equal(JSON.stringify(result).includes('SECRET'),false);
  await assert.rejects(()=>localizeSourceSnapshot({schema_version:1,records:[]}));
});
test('public snapshot has language-independent caching and no private draft lookup',async()=>{
  const snapshot={schema_version:2,as_of:'2026-12-20T00:00:00Z',records:[record]};
  const env={WEB_ORIGIN:'https://example.org',AUDIO:{get:async()=>({json:async()=>structuredClone(snapshot)})}};
  const request=new Request('https://api.example.org/api/v2/public/source-catalogue',{headers:{origin:env.WEB_ORIGIN}});
  const response=await worker.fetch(request,env,{});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('access-control-allow-origin'),env.WEB_ORIGIN);
  assert.match(response.headers.get('cache-control'),/max-age=300/);
  const result=await response.json();
  assert.equal(result.records.length,1);
  assert.deepEqual(result.records[0].university_name,record.university_name);
  assert.equal(result.records[0].program.soy_program_code,'code-1');
  assert.equal((await worker.fetch(request,{...env,AUDIO:{get:async()=>({json:async()=>({schema_version:1})})}},{})).status,503);
});
test('combined public endpoint preserves counts, ranking and cache isolation',async()=>{
  const legacy={schema_version:1,as_of:'2026-12-20T00:00:00Z',catalog:{total:1,records:[publicRecord]}};
  const source={schema_version:2,as_of:legacy.as_of,records:[{...record,program:{...record.program,soy_program_code:'code-2'}}]};
  const reads=[];
  const env={WEB_ORIGIN:'https://example.org',AUDIO:{get:async key=>{
    reads.push(key);
    return new Response(JSON.stringify(key.includes('/v2/')?source:legacy));
  }}};
  const stored=new Map(), previous=globalThis.caches;
  globalThis.caches={default:{
    match:async key=>stored.get(key.url)?.clone(),
    put:async (key,response)=>{stored.set(key.url,response.clone());}
  }};
  try {
    const request=new Request('https://api.example.org/api/v1/public-catalogue/v1',{headers:{origin:env.WEB_ORIGIN}});
    const first=await worker.fetch(request,env,{});
    const result=await first.json();
    assert.equal(result.catalog.total,2);
    assert.deepEqual(result.catalog.records.map(r=>r.program.soy_program_code).sort(),['code-1','code-2']);
    assert.equal(result.catalog.records.find(r=>r.program.soy_program_code==='code-2').university_name.tj,'Донишгоҳ');
    assert.equal(result.catalog.facets.location_labels.China.tj,'Чин');
    const before=reads.length;
    const cached=await worker.fetch(request,env,{});
    assert.equal(reads.length,before);
    assert.equal(cached.headers.get('access-control-allow-origin'),env.WEB_ORIGIN);
    const other=await worker.fetch(new Request(request.url,{headers:{origin:'https://other.example'}}),env,{});
    assert.equal(other.headers.get('access-control-allow-origin'),null);
    assert.ok(reads.length>before);
  } finally {globalThis.caches=previous;}
});

test('all release translations have both locales and preserve numeric tokens',async()=>{
  const {catalogueTranslations:t}=await import('../src/source-catalogue-translations.js');
  assert.equal(Object.keys(t.institutions).length,25);
  assert.equal(Object.keys(t.programmes).length,212);
  assert.equal(Object.keys(t.facts).length,209);
  const numbers=s=>(s.replace(/(?<=\d)[ ,](?=\d{3}(?:\D|$))/g,'').match(/\d+(?:\.\d+)?/g)||[]).sort();
  for(const entry of [...Object.values(t.institutions),...Object.values(t.programmes),...Object.values(t.locations)]) {
    assert.ok(entry.ru?.trim() && entry.tj?.trim());
  }
  for(const [english,entry] of Object.entries(t.facts)) for(const locale of ['ru','tj']) {
    assert.ok(entry[locale]?.trim());
    assert.deepEqual(numbers(entry[locale]),entry.numbers,locale+' numeric fidelity');
  }
  for(const [code,entry] of Object.entries(t.programmes)) {
    const source={...record,public_id:entry.id,program:{...record.program,soy_program_code:code,name:{en:entry.en}}};
    const [translated]=await localizeSourceRecords([source]);
    assert.equal(translated.program.name.ru,entry.ru);
    assert.equal(translated.program.name.tj,entry.tj);
    assert.equal(translated.program.soy_program_code,code);
    const changed={...source,program:{...source.program,name:{en:'Changed source title'}}};
    assert.equal((await localizeSourceRecords([changed]))[0].program.name.ru,undefined);
  }
});
