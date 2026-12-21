// Run after a production build.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const code = readFileSync(new URL('../dist/sw.js', import.meta.url), 'utf8');
function worker({failCache=false, mime='application/json'}={}) {
  const handlers = {}, entries = new Map(); let fetches = 0;
  const cache = {
    async match(key) { return entries.get(key); },
    async put(key, value) { entries.set(key, value); },
  };
  const self = {location:{origin:'https://example.test'}, addEventListener:(name, fn)=>{handlers[name]=fn;}};
  const caches = {async open(){if(failCache) throw Error('quota'); return cache;}};
  const fetch = async request => {
    fetches++;
    return {status:200,type:'basic',redirected:false,url:request.url,
      headers:{get:()=>mime},clone(){return this;}};
  };
  vm.runInNewContext(code,{self,caches,fetch,URL,Response});
  function request(path) {
    let result;
    handlers.fetch({request:{method:'GET',mode:'cors',url:'https://example.test'+path},
      respondWith(p){result=p;}});
    return result;
  }
  return {request, count:()=>fetches};
}
test('only exact public curriculum responses enter the runtime cache', async()=>{
  const w=worker();
  assert.equal(w.request('/api/v1/curriculum/words'),undefined);
  assert.equal(w.request('/curriculum/v1/hsk-1.json?user=1'),undefined);
  await w.request('/curriculum/v1/hsk-1.json');
  await w.request('/curriculum/v1/hsk-1.json');
  assert.equal(w.count(),1);
});
test('only the versioned public catalogue enters the runtime cache', async()=>{
  const w=worker();
  assert.equal(w.request('/catalogue/universities-v1.json?user=1'),undefined);
  assert.equal(w.request('/api/v1/universities'),undefined);
  await w.request('/catalogue/universities-v1.json');
  await w.request('/catalogue/universities-v1.json');
  assert.equal(w.count(),1);
});
test('cache failure and wrong MIME do not break online requests', async()=>{
  const w=worker({failCache:true});
  assert.equal((await w.request('/curriculum/v1/hsk-1.json')).status,200);
  const wrong=worker({mime:'text/html'});
  await wrong.request('/curriculum/v1/hsk-1.json');
  await wrong.request('/curriculum/v1/hsk-1.json');
  assert.equal(wrong.count(),2);
});
