import { learnerStreak } from './streak.js';

const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
const now=()=>Math.floor(Date.now()/1000);
const CODE=/^[A-HJ-NP-Z2-9]{16}$/;
function newCode(){const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789',bytes=crypto.getRandomValues(new Uint8Array(16));return [...bytes].map(byte=>alphabet[byte%alphabet.length]).join('');}
async function bounded(request){if(Number(request.headers.get('Content-Length')||0)>4096)return null;const reader=request.body?.getReader();if(!reader)return null;const decoder=new TextDecoder();let size=0,text='';for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();return null;}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();try{const data=JSON.parse(text);return data&&typeof data==='object'&&!Array.isArray(data)?data:null;}catch{return null;}}
async function limit(env,key,max=20){const at=now(),result=await env.DB.prepare(`INSERT INTO rate_limits(key,window_start,hit_count) VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END,hit_count=CASE WHEN window_start<=? THEN 1 ELSE hit_count+1 END RETURNING hit_count`).bind(`friends:${key}`,at,at-600,at-600).all();return Number(result.results?.[0]?.hit_count)<=max;}
async function preferences(env,id){let row=await env.DB.prepare('SELECT public_code,share_statistics,share_telegram,telegram_username,telegram_verified_at FROM learner_preferences WHERE user_id=?').bind(id).first();if(row?.public_code)return row;for(let i=0;i<3;i++){try{await env.DB.prepare('INSERT INTO learner_preferences(user_id,public_code,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET public_code=COALESCE(public_code,excluded.public_code)').bind(id,newCode(),now()).run();break;}catch{if(i===2)throw new Error('code_generation_failed');}}return env.DB.prepare('SELECT public_code,share_statistics,share_telegram,telegram_username,telegram_verified_at FROM learner_preferences WHERE user_id=?').bind(id).first();}
async function lookup(env,code){return CODE.test(String(code||''))?env.DB.prepare('SELECT u.id,u.display_name,u.language,p.public_code,p.share_statistics,p.share_telegram,p.telegram_username,p.telegram_verified_at FROM learner_preferences p JOIN users u ON u.id=p.user_id WHERE p.public_code=? AND u.active=1 AND u.verified_at IS NOT NULL').bind(code).first():null;}
const pair=(a,b)=>a<b?[a,b]:[b,a];
async function blocked(env,a,b){return Boolean(await env.DB.prepare('SELECT 1 FROM friend_blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?) LIMIT 1').bind(a,b,b,a).first());}
async function friendship(env,a,b){const [low,high]=pair(a,b);return Boolean(await env.DB.prepare('SELECT 1 FROM friendships WHERE user_low=? AND user_high=?').bind(low,high).first());}
async function socialList(env,id){
  const friends=await env.DB.prepare(`SELECT u.display_name,p.public_code,p.share_statistics,p.share_telegram,p.telegram_username,p.telegram_verified_at,f.created_at FROM friendships f JOIN users u ON u.id=CASE WHEN f.user_low=? THEN f.user_high ELSE f.user_low END JOIN learner_preferences p ON p.user_id=u.id WHERE (f.user_low=? OR f.user_high=?) AND NOT EXISTS(SELECT 1 FROM friend_blocks b WHERE (b.blocker_id=? AND b.blocked_id=u.id) OR (b.blocker_id=u.id AND b.blocked_id=?)) ORDER BY f.created_at DESC LIMIT 100`).bind(id,id,id,id,id).all();
  const requests=await env.DB.prepare(`SELECT r.id,r.status,r.created_at,r.requester_id,r.recipient_id,u.display_name,p.public_code FROM friend_requests r JOIN users u ON u.id=CASE WHEN r.requester_id=? THEN r.recipient_id ELSE r.requester_id END JOIN learner_preferences p ON p.user_id=u.id WHERE (r.requester_id=? OR r.recipient_id=?) AND r.status='pending' ORDER BY r.created_at DESC LIMIT 100`).bind(id,id,id).all();
  return {friends:(friends.results||[]).map(row=>({display_name:row.display_name,public_code:row.public_code,statistics_available:Boolean(row.share_statistics),telegram_available:Boolean(row.share_telegram&&row.telegram_verified_at&&row.telegram_username),since:row.created_at})),incoming:(requests.results||[]).filter(row=>row.recipient_id===id).map(({id,display_name,public_code,created_at})=>({id,display_name,public_code,created_at})),outgoing:(requests.results||[]).filter(row=>row.requester_id===id).map(({id,display_name,public_code,created_at})=>({id,display_name,public_code,created_at}))};
}
async function stats(env,viewer,target){
  const [own,targetPref]=await Promise.all([preferences(env,viewer),preferences(env,target.id)]);
  if(!own.share_statistics||!targetPref.share_statistics||!await friendship(env,viewer,target.id)||await blocked(env,viewer,target.id))return json({error:'statistics_unavailable'},403);
  const totals=await env.DB.prepare("SELECT level,COUNT(DISTINCT word_id) AS total FROM curriculum_words WHERE level IN ('1','2','3','4') AND lower(json_extract(payload_json,'$.verification_status')) IN ('founder_approved','human_approved','verified','approved') GROUP BY level").all();
  const mastered=await env.DB.prepare("SELECT m.user_id,m.level,COUNT(DISTINCT m.word_id) AS completed FROM current_vocabulary_mastery m JOIN curriculum_words c ON c.word_id=m.word_id AND c.level=CAST(m.level AS TEXT) WHERE m.user_id IN (?,?) AND m.mastered=1 AND lower(json_extract(c.payload_json,'$.verification_status')) IN ('founder_approved','human_approved','verified','approved') GROUP BY m.user_id,m.level").bind(viewer,target.id).all();
  const count=(id,level)=>Number((mastered.results||[]).find(row=>row.user_id===id&&Number(row.level)===level)?.completed||0);
  const levels=[1,2,3,4].map(level=>{const total=Number((totals.results||[]).find(row=>Number(row.level)===level)?.total||0);const yours=count(viewer,level),theirs=count(target.id,level);return {level,total,yours,theirs,your_percent:total?Math.round(yours*1000/total)/10:0,friend_percent:total?Math.round(theirs*1000/total)/10:0};});
  const overall={total:levels.reduce((n,row)=>n+row.total,0),yours:levels.reduce((n,row)=>n+row.yours,0),theirs:levels.reduce((n,row)=>n+row.theirs,0)};
  overall.your_percent=overall.total?Math.round(overall.yours*1000/overall.total)/10:0;overall.friend_percent=overall.total?Math.round(overall.theirs*1000/overall.total)/10:0;overall.difference_points=Math.round((overall.friend_percent-overall.your_percent)*10)/10;
  const friendStreak=await learnerStreak(env.DB,target.id);
  const contact=targetPref.share_telegram&&targetPref.telegram_verified_at&&/^[A-Za-z0-9_]{5,32}$/.test(targetPref.telegram_username||'')?`https://t.me/${targetPref.telegram_username}`:null;
  return json({display_name:target.display_name,public_code:target.public_code,levels,overall,friend_streak:friendStreak.current,telegram_contact_url:contact});
}
export async function friendsRoute(request,env,current,url){
  if(!url.pathname.startsWith('/api/v1/friends'))return null;
  if(env.FRIENDS_ENABLED!=='true')return json({error:'not_found'},404);
  if(!current.row.verified_at)return json({error:'email_not_verified'},403);
  const path=url.pathname,method=request.method,id=current.row.id;
  if(method==='GET'&&path==='/api/v1/friends/me'){const p=await preferences(env,id);return json({public_code:p.public_code,share_statistics:Boolean(p.share_statistics),share_telegram:Boolean(p.share_telegram),telegram_linked:Boolean(p.telegram_verified_at)});}
  if(method==='GET'&&path==='/api/v1/friends')return json(await socialList(env,id));
  if(method==='GET'&&path==='/api/v1/friends/find'){
    const ip=request.headers.get('CF-Connecting-IP');
    const secret=String(env.RATE_LIMIT_SECRET||'').trim();
    if(!ip||!secret||/^(configure-me|REPLACE_)/i.test(secret))return json({error:'rate_limit_unavailable'},503);
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`${secret}:friends:${ip}`));const key=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');if(!await limit(env,`find-ip:${key}`,40))return json({error:'rate_limited'},429);
    if(!await limit(env,`find:${id}`,15))return json({error:'rate_limited'},429);
    const target=await lookup(env,url.searchParams.get('code'));
    if(!target||target.id===id||await blocked(env,id,target.id))return json({error:'not_found'},404);
    return json({display_name:target.display_name,public_code:target.public_code,is_friend:await friendship(env,id,target.id)});
  }
  const statMatch=path.match(/^\/api\/v1\/friends\/([A-HJ-NP-Z2-9]{16})\/stats$/);
  if(method==='GET'&&statMatch){const target=await lookup(env,statMatch[1]);return target&&target.id!==id?stats(env,id,target):json({error:'not_found'},404);}
  const profileMatch=path.match(/^\/api\/v1\/friends\/([A-HJ-NP-Z2-9]{16})\/profile$/);
  if(method==='GET'&&profileMatch){
    const target=await lookup(env,profileMatch[1]);
    if(!target||target.id===id||await blocked(env,id,target.id)||!await friendship(env,id,target.id))return json({error:'not_found'},404);
    const contact=target.share_telegram&&target.telegram_verified_at&&/^[A-Za-z0-9_]{5,32}$/.test(target.telegram_username||'')?`https://t.me/${target.telegram_username}`:null;
    return json({display_name:target.display_name,public_code:target.public_code,telegram_contact_url:contact,telegram_notice:'Telegram conversations use Telegram privacy and messaging controls.'});
  }
  if(method==='GET')return json({error:'not_found'},404);
  if(request.headers.get('X-CSRF-Token')!==current.row.csrf_token)return json({error:'csrf_failed'},403);
  if(!await limit(env,`write:${id}`,30))return json({error:'rate_limited'},429);
  const body=await bounded(request);if(body===null&&method!=='DELETE')return json({error:'invalid_json'},400);
  if(method==='PUT'&&path==='/api/v1/friends/preferences'){
    if(typeof body.share_statistics!=='boolean'||typeof body.share_telegram!=='boolean')return json({error:'invalid_preferences'},422);
    await preferences(env,id);await env.DB.prepare('UPDATE learner_preferences SET share_statistics=?,share_telegram=?,updated_at=? WHERE user_id=?').bind(Number(body.share_statistics),Number(body.share_telegram),now(),id).run();return json({ok:true});
  }
  if(method==='POST'&&path==='/api/v1/friends/requests'){
    const target=await lookup(env,body.public_code);if(!target||target.id===id||await blocked(env,id,target.id))return json({error:'recipient_unavailable'},404);
    const open=await env.DB.prepare("SELECT COUNT(*) AS n FROM friend_requests WHERE requester_id=? AND status='pending'").bind(id).first();if(Number(open?.n)>=20)return json({error:'too_many_pending_requests'},429);
    if(await friendship(env,id,target.id))return json({error:'already_friends'},409);
    const pending=await env.DB.prepare("SELECT id FROM friend_requests WHERE ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)) AND status='pending'").bind(id,target.id,target.id,id).first();if(pending)return json({error:'request_pending'},409);
    try{await env.DB.prepare("INSERT INTO friend_requests(id,requester_id,recipient_id,status,created_at,updated_at) VALUES(?,?,?,'pending',?,?)").bind(crypto.randomUUID(),id,target.id,now(),now()).run();}catch{return json({error:'request_pending'},409);}
    return json({ok:true},201);
  }
  const decision=path.match(/^\/api\/v1\/friends\/requests\/([a-f0-9-]{36})\/(accept|decline|cancel)$/);
  if(method==='POST'&&decision){
    if(decision[2]==='accept'&&body?.acknowledge_statistics_sharing!==true)return json({error:'sharing_notice_required'},422);
    const row=await env.DB.prepare("SELECT requester_id,recipient_id FROM friend_requests WHERE id=? AND status='pending'").bind(decision[1]).first();if(!row)return json({error:'request_unavailable'},404);
    if(decision[2]==='cancel'?row.requester_id!==id:row.recipient_id!==id)return json({error:'request_unavailable'},404);
    if(await blocked(env,row.requester_id,row.recipient_id))return json({error:'request_unavailable'},404);
    const [low,high]=pair(row.requester_id,row.recipient_id),at=now();
    const writes=[env.DB.prepare("UPDATE friend_requests SET status=?,updated_at=? WHERE id=? AND status='pending'").bind(decision[2]==='accept'?'accepted':decision[2]==='decline'?'declined':'cancelled',at,decision[1])];
    if(decision[2]==='accept')writes.push(env.DB.prepare('INSERT OR IGNORE INTO friendships(user_low,user_high,created_at) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM friend_requests WHERE id=? AND status=\'accepted\')').bind(low,high,at,decision[1]));
    const result=await env.DB.batch(writes);return Number(result[0]?.meta?.changes||0)?json({ok:true}):json({error:'request_unavailable'},409);
  }
  const relation=path.match(/^\/api\/v1\/friends\/([A-HJ-NP-Z2-9]{16})\/(remove|block|unblock)$/);
  if(method==='POST'&&relation){const target=await lookup(env,relation[1]);if(!target||target.id===id)return json({error:'recipient_unavailable'},404);const [low,high]=pair(id,target.id);
    if(relation[2]==='remove'){await env.DB.prepare('DELETE FROM friendships WHERE user_low=? AND user_high=?').bind(low,high).run();return json({ok:true});}
    if(relation[2]==='block'){await env.DB.batch([env.DB.prepare('INSERT OR IGNORE INTO friend_blocks(blocker_id,blocked_id,created_at) VALUES(?,?,?)').bind(id,target.id,now()),env.DB.prepare('DELETE FROM friendships WHERE user_low=? AND user_high=?').bind(low,high),env.DB.prepare("UPDATE friend_requests SET status='cancelled',updated_at=? WHERE ((requester_id=? AND recipient_id=?) OR (requester_id=? AND recipient_id=?)) AND status='pending'").bind(now(),id,target.id,target.id,id)]);return json({ok:true});}
    await env.DB.prepare('DELETE FROM friend_blocks WHERE blocker_id=? AND blocked_id=?').bind(id,target.id).run();return json({ok:true});
  }
  return json({error:'not_found'},404);
}
