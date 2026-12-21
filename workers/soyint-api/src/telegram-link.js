import { readBoundedJson, readBoundedText } from './request-body.js';
const enc=new TextEncoder(),now=()=>Math.floor(Date.now()/1000);
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
const b64=bytes=>{let value='';for(const byte of bytes)value+=String.fromCharCode(byte);return btoa(value).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');};
async function hmac(secret,value){const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return b64(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(value))));}
export const signTelegramLinkPayload=hmac;
async function equal(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
async function parse(request,max=2048){const result=await readBoundedJson(request,max);return result.tooLarge?{tooLarge:true}:result;}
const validUsername=value=>/^[A-Za-z0-9_]{5,32}$/.test(value||'');
export async function telegramLinkRoute(request,env,current,url){
 if(!url.pathname.startsWith('/api/v1/telegram-link'))return null;
 if(env.TELEGRAM_LINKING_ENABLED!=='true')return json({error:'not_found'},404);
 if(!env.TELEGRAM_LINK_SECRET||!env.TELEGRAM_BOT_USERNAME)return json({error:'service_unavailable'},503);
 const id=current.row.id,path=url.pathname;
 if(path==='/api/v1/telegram-link/status'&&request.method==='GET'){const row=await env.DB.prepare('SELECT telegram_username,telegram_verified_at FROM learner_preferences WHERE user_id=?').bind(id).first();return json({linked:Boolean(row?.telegram_verified_at),username:row?.telegram_verified_at?row.telegram_username:null});}
 if(request.headers.get('X-CSRF-Token')!==current.row.csrf_token)return json({error:'csrf_failed'},403);
 if(path==='/api/v1/telegram-link/start'&&request.method==='POST'){
  const parsed=await parse(request),body=parsed.value;if(parsed.tooLarge)return json({error:'payload_too_large'},413);const username=String(body?.username||'').replace(/^@/,'');if(!validUsername(username))return json({error:'invalid_username'},422);
  const count=await env.DB.prepare('SELECT COUNT(*) AS n FROM telegram_link_challenges WHERE user_id=? AND created_at>?').bind(id,now()-3600).first();if(Number(count?.n)>=5)return json({error:'rate_limited'},429);
  const challenge=b64(crypto.getRandomValues(new Uint8Array(24))),challengeHash=await hmac(env.TELEGRAM_LINK_SECRET,`challenge:${challenge}`),recordId=crypto.randomUUID(),at=now();
  await env.DB.prepare('UPDATE telegram_link_challenges SET used_at=? WHERE user_id=? AND used_at IS NULL').bind(at,id).run();
  await env.DB.prepare('INSERT INTO telegram_link_challenges(id,user_id,challenge_hash,telegram_username,expires_at,created_at) VALUES(?,?,?,?,?,?)').bind(recordId,id,challengeHash,username,at+600,at).run();
  return json({challenge_id:recordId,deep_link:`https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=link_${challenge}`,expires_in:600});
 }
 if(path==='/api/v1/telegram-link/verify'&&request.method==='POST'){
  const parsed=await parse(request),body=parsed.value;if(parsed.tooLarge)return json({error:'payload_too_large'},413);const challengeId=String(body?.challenge_id||''),code=String(body?.code||'').trim();if(!/^[a-f0-9-]{36}$/.test(challengeId)||!/^\d{6}$/.test(code))return json({error:'invalid_verification'},422);
  const row=await env.DB.prepare('SELECT * FROM telegram_link_challenges WHERE id=? AND user_id=?').bind(challengeId,id).first();if(!row||row.used_at||row.expires_at<=now()||!row.code_hash||!row.telegram_user_id)return json({error:'verification_unavailable'},409);
  if(row.attempts>=5)return json({error:'attempts_exhausted'},429);
  const actual=await hmac(env.TELEGRAM_LINK_SECRET,`code:${challengeId}:${code}`);if(!await equal(actual,row.code_hash)){await env.DB.prepare('UPDATE telegram_link_challenges SET attempts=attempts+1 WHERE id=?').bind(challengeId).run();return json({error:'invalid_code'},422);}
  const occupied=await env.DB.prepare('SELECT user_id FROM learner_preferences WHERE telegram_user_id=? AND user_id<>?').bind(row.telegram_user_id,id).first();if(occupied)return json({error:'telegram_already_linked'},409);
  const at=now();await env.DB.batch([env.DB.prepare('INSERT INTO learner_preferences(user_id,telegram_user_id,telegram_username,telegram_verified_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET telegram_user_id=excluded.telegram_user_id,telegram_username=excluded.telegram_username,telegram_verified_at=excluded.telegram_verified_at,share_telegram=0,updated_at=excluded.updated_at').bind(id,row.telegram_user_id,row.telegram_username,at,at),env.DB.prepare('UPDATE telegram_link_challenges SET used_at=?,attempts=attempts+1 WHERE id=? AND used_at IS NULL').bind(at,challengeId)]);return json({ok:true,username:row.telegram_username});
 }
 if(path==='/api/v1/telegram-link/unlink'&&request.method==='POST'){await env.DB.prepare('UPDATE learner_preferences SET telegram_user_id=NULL,telegram_username=NULL,telegram_verified_at=NULL,share_telegram=0,updated_at=? WHERE user_id=?').bind(now(),id).run();return json({ok:true});}
 return json({error:'not_found'},404);
}
export async function telegramLinkClaim(request,env,url){
 if(url.pathname!=='/internal/telegram-link/claim'||request.method!=='POST')return null;
 if(env.TELEGRAM_LINKING_ENABLED!=='true'||!env.TELEGRAM_LINK_SECRET)return json({error:'not_found'},404);
 const origin=request.headers.get('Origin');if((origin&&origin!==env.WEB_ORIGIN)||request.headers.get('Sec-Fetch-Site')==='cross-site'){try{await request.body?.cancel();}catch{}return json({error:'origin_not_allowed'},403);}
 const bounded=await readBoundedText(request,2048);if(bounded.tooLarge)return json({error:'invalid_request'},400);if(bounded.text===null)return json({error:'invalid_request'},400);
 const signature=request.headers.get('X-SOYINT-Link-Signature');if(!await equal(signature,await hmac(env.TELEGRAM_LINK_SECRET,bounded.text)))return json({error:'forbidden'},403);
 let body;try{body=JSON.parse(bounded.text);}catch{return json({error:'invalid_request'},400);}if(!body||typeof body!=='object'||Array.isArray(body))return json({error:'invalid_request'},400);
 const challenge=String(body.challenge||''),telegramId=String(body.telegram_user_id||''),username=String(body.telegram_username||'');if(!/^[A-Za-z0-9_-]{32}$/.test(challenge)||!/^\d{1,20}$/.test(telegramId)||!validUsername(username))return json({error:'invalid_request'},422);
 const challengeHash=await hmac(env.TELEGRAM_LINK_SECRET,`challenge:${challenge}`),row=await env.DB.prepare('SELECT id,telegram_username,expires_at,used_at,code_hash FROM telegram_link_challenges WHERE challenge_hash=?').bind(challengeHash).first();if(!row||row.used_at||row.code_hash||row.expires_at<=now()||row.telegram_username.toLowerCase()!==username.toLowerCase())return json({error:'challenge_unavailable'},409);
 const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0'),codeHash=await hmac(env.TELEGRAM_LINK_SECRET,`code:${row.id}:${code}`);await env.DB.prepare('UPDATE telegram_link_challenges SET code_hash=?,telegram_user_id=?,telegram_username=? WHERE id=? AND code_hash IS NULL AND used_at IS NULL').bind(codeHash,telegramId,username,row.id).run();return json({challenge_id:row.id,code,expires_at:row.expires_at});
}
