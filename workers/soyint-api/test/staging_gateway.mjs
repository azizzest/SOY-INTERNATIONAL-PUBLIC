import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
const template=readFileSync(new URL('../../../deploy/staging/api-entry.template.js',import.meta.url),'utf8');
async function gateway(verified){const code=template.replace("import api from './core.js';",`const api={fetch:async()=>Response.json({user:{verified:${verified}}})};`).replace('__PRIVATE_ASSETS__',JSON.stringify({'/hanzi-data/你.json':{strokes:['fixture'],medians:[[[0,0],[1,1]]]}}));return(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).default;}
test('staging private stroke assets require a verified account and never use public static fallback',async()=>{
 const env={ASSETS:{fetch(){throw new Error('Static fallback must not be used')}}};
 for(const verified of [false,true]){const api=await gateway(verified),r=await api.fetch(new Request('https://preview.test/hanzi-data/%E4%BD%A0.json'),env,{});assert.equal(r.status,verified?200:401);assert.equal(r.headers.get('cache-control'),'private, no-store');if(!verified)assert.equal((await r.text()).includes('fixture'),false);}
});
test('login API remains usable when registration legal gates are disabled',async()=>{
 const {accountApiAvailable,currentAccount}=await import('../../../app/src/app/account.js');const prev=globalThis.fetch;
 globalThis.__SOYINT_ACCOUNT_API__={enabled:true,legalApproved:false,registrationEnabled:false,origin:'https://isolated.test'};
 globalThis.fetch=async url=>{assert.equal(url,'https://isolated.test/api/v1/me');return Response.json({user:{verified:true},csrf_token:'fixture'});};
 try{assert.equal(accountApiAvailable(),true);assert.equal((await currentAccount()).user.verified,true);}finally{globalThis.fetch=prev;delete globalThis.__SOYINT_ACCOUNT_API__;}
});
