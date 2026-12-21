import { practiceAudioBinding } from './audio-manifest.js';
import { LISTENING_PINS, SCREEN_WORD_PINS, CLEAN_WORD_PIN } from './listening-practice-pins.js';
import { CANONICAL_AUDIO_WORD_ID } from './canonical-audio-word-id.js';
import { readBoundedJson } from './request-body.js';
import { practiceExpansionTokenValid } from './practice-expansion-import.js';

const hash = async data => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(x=>x.toString(16).padStart(2,'0')).join('');
const response = (data,status=200) => new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
export async function handleListeningPracticeImport(request, env) {
  if (env.LISTENING_PRACTICE_IMPORT_ENABLED !== 'true' || !practiceExpansionTokenValid(request,env) || !env.AUDIO)
    return response({error:'unavailable'},404);
  let body, batch, digest;
  try {
    const parsed = await readBoundedJson(request,512*1024);
    if (parsed.tooLarge) throw Error();
    body = parsed.value;
    if (typeof body.batch_json !== 'string') throw Error();
    digest = await hash(new TextEncoder().encode(body.batch_json));
    if (!LISTENING_PINS.has(digest) && !SCREEN_WORD_PINS.has(digest)) throw Error();
    batch = JSON.parse(body.batch_json);
    if (batch.schema_version!==1 || batch.kind!==(digest===CLEAN_WORD_PIN?'clean_word':SCREEN_WORD_PINS.has(digest)?'screen_word':LISTENING_PINS.get(digest)) || !Array.isArray(batch.entries) || batch.entries.length>100) throw Error();
  } catch { return response({error:'invalid_batch'},422); }
  const offset=Number(body.offset);
  if (!Number.isSafeInteger(offset) || offset<0 || offset>=batch.entries.length || offset%10!==0) return response({error:'invalid_offset'},422);
  const entries=batch.entries.slice(offset,offset+10);
  const statements=[];
  try {
    if (batch.kind==='screen_word' || batch.kind==='clean_word') {
      const release=practiceAudioBinding(env);
      if (!release) throw Error();
      for (const e of entries) {
        const m=e.technical_screen?.metrics, level=Number(e.level);
        if ((batch.kind==='clean_word' ? e.technical_qa!=='PASS_AFINFO_MP3_24000HZ_MONO' : !m || e.technical_screen.policy!=='proposed_non_graded_silence_screen_v1' || m.decode_ok!==true
          || m.peak_dbfs < -15 || m.rms_dbfs < -30 || m.duration_ms < 900 || m.leading_silence_seconds>0.5 || m.trailing_silence_seconds>0.5
          || !Array.isArray(m.internal_silence_intervals_seconds) || m.internal_silence_intervals_seconds.some(x=>x>0.65)
          || (m.leading_silence_seconds+m.trailing_silence_seconds+m.internal_silence_intervals_seconds.reduce((a,b)=>a+b,0))*1000>m.duration_ms*0.5)
          || !Number.isInteger(level) || level<1 || level>4 || !CANONICAL_AUDIO_WORD_ID.test(e.word_id || '')
          || e.pronunciation_verified!==false || e.graded_eligible!==false || e.r2_key!=='corpus/v1/sha256/'+e.media_sha256+'.mp3') throw Error();
        const member=await env.DB.prepare('SELECT v.payload_json FROM slm_curriculum_memberships m JOIN slm_vocabulary v ON v.word_id=m.word_id WHERE m.level=? AND m.word_id=?').bind(level,e.word_id).first();
        const vocab=member && JSON.parse(member.payload_json);
        if (!vocab || vocab.hanzi!==e.source_record?.hanzi || vocab.pinyin!==e.source_record?.pinyin) throw Error();
        const object=await env.AUDIO.get(e.r2_key);
        if (!object || object.size!==e.byte_length || !object.etag || await hash(await object.arrayBuffer())!==e.media_sha256) throw Error();
        const acceptance=JSON.stringify({schema_version:3,release_scope:'non_graded_practice',pronunciation_verified:false,graded_eligible:false,
          batch_sha256:digest,manifest_sha256:digest,r2_upload_receipt_sha256:digest,founder_attestation_sha256:release.founder_attestation_sha256,
          corpus_manifest_sha256:release.corpus_manifest_sha256,canonical_mappings_sha256:release.canonical_mappings_sha256,
          technical_qa:'PASS_AFINFO_MP3_24000HZ_MONO',object_etag:object.etag,screened_word:true,level,word_id:e.word_id,sha256:e.media_sha256});
        statements.push(env.DB.prepare(`INSERT INTO slm_audio_assets(level,word_id,storage_key,content_sha256,byte_length,media_type,language,pronunciation_type,status,verified_at,created_at,acceptance_json,release_scope,pronunciation_verified)
          VALUES(?,?,?,?,?,'audio/mpeg','zh','lexical','published',unixepoch(),unixepoch(),?,'non_graded_practice',0)
          ON CONFLICT(level,word_id) DO UPDATE SET word_id=excluded.word_id WHERE content_sha256=excluded.content_sha256 AND acceptance_json=excluded.acceptance_json`)
          .bind(level,e.word_id,e.r2_key,e.media_sha256,e.byte_length,acceptance));
      }
      const results=await env.DB.batch(statements);
      if (results.some(r=>Number(r?.meta?.changes||0)!==1)) return response({error:'conflict'},409);
      return response({ok:true,processed:entries.length,skipped:0,next_offset:offset+entries.length<batch.entries.length?offset+entries.length:null});
    }
    const standalone = batch.kind==='character_standalone' || batch.kind==='screen_character';
    const screened = batch.kind.startsWith('screen_');
    let skipped=0;
    for (const e of entries) {
      if (!screened && Array.isArray(e.acoustic_flags) && e.acoustic_flags.length) { skipped++; continue; }
      if (screened) {
        const m=e.technical_screen?.metrics;
        if (e.technical_screen?.policy!=='proposed_non_graded_silence_screen_v1' || !m || m.decode_ok!==true || m.peak_dbfs < -15 || m.rms_dbfs < -30 || m.duration_ms < 900 || m.leading_silence_seconds > 0.5 || m.trailing_silence_seconds > 0.5 || !Array.isArray(m.internal_silence_intervals_seconds) || m.internal_silence_intervals_seconds.some(x=>x>0.65) || (m.leading_silence_seconds+m.trailing_silence_seconds+m.internal_silence_intervals_seconds.reduce((a,b)=>a+b,0))*1000 > m.duration_ms*0.5) throw Error();
      }
      if (!/^[a-f0-9]{32}$/.test(e.asset_id) || !['example_sentence','character_reading','character'].includes(e.kind)
          || typeof e.text!=='string' || await hash(new TextEncoder().encode(e.text))!==e.prompt_sha256
          || !/^[a-f0-9]{64}$/.test(e.media_sha256) || !Number.isSafeInteger(e.byte_length) || e.byte_length<1 || e.byte_length>2000000
          || (!screened && e.decode_ok!==true) || e.technical_qa!=='PASS_AFINFO_MP3_24000HZ_MONO' || !Array.isArray(e.acoustic_flags)
          || (!screened && e.acoustic_flags.length!==0) || e.pronunciation_verified!==false || e.graded_eligible!==false || !Array.isArray(e.level_bindings)
          || (!standalone && !e.level_bindings.length) || !Array.isArray(e.word_ids) || (e.kind==='example_sentence' && !e.word_ids.length)
          || e.word_ids.some(w=>!CANONICAL_AUDIO_WORD_ID.test(w)) || typeof e.r2_key!=='string') throw Error();
      const object=await env.AUDIO.get(e.r2_key);
      if (!object || object.size!==e.byte_length) throw Error();
      const bytes=await object.arrayBuffer();
      if (await hash(bytes)!==e.media_sha256) throw Error();
      if (!object.etag) throw Error();
      if (e.r2_key !== 'corpus/v1/sha256/' + e.media_sha256 + '.mp3') throw Error();
      if (e.kind === 'character_reading' || e.kind === 'character') {
        if ([...e.text].length !== 1) throw Error();
        const refs = standalone ? {results:[]} : await env.DB.prepare(`SELECT m.level,m.word_id,v.payload_json FROM json_each(?) j
          CROSS JOIN slm_curriculum_memberships m ON m.level=json_extract(j.value,'$.level') AND m.word_id=json_extract(j.value,'$.word_id')
          JOIN slm_vocabulary v ON v.word_id=m.word_id`).bind(JSON.stringify(e.level_bindings)).all();
        if ((refs.results || []).length !== e.level_bindings.length || refs.results.some(r => !JSON.parse(r.payload_json).hanzi?.includes(e.text))) throw Error();
      }
      const kind=e.kind==='example_sentence'?'sentence':'character';
      statements.push(env.DB.prepare(`INSERT INTO slm_listening_practice_assets(asset_id,kind,text,sha256,bytes,media_type,storage_key,object_etag,batch_sha256,release_scope,pronunciation_verified,standalone)
        VALUES(?,?,?,?,?,'audio/mpeg',?,?,?,'non_graded_practice',0,?) ON CONFLICT(asset_id) DO UPDATE SET asset_id=excluded.asset_id WHERE sha256=excluded.sha256 AND bytes=excluded.bytes AND storage_key=excluded.storage_key AND object_etag=excluded.object_etag AND text=excluded.text AND kind=excluded.kind AND batch_sha256=excluded.batch_sha256`)
        .bind(e.asset_id,kind,e.text,e.media_sha256,e.byte_length,e.r2_key,object.etag,digest,standalone?1:0));
      for (const binding of e.level_bindings) {
        if (!Number.isInteger(binding.level) || binding.level<1 || binding.level>4 || !CANONICAL_AUDIO_WORD_ID.test(binding.word_id || '')) throw Error();
        statements.push(env.DB.prepare('INSERT INTO slm_listening_practice_words(level,word_id,asset_id) VALUES(?,?,?) ON CONFLICT(level,word_id,asset_id) DO UPDATE SET asset_id=excluded.asset_id')
          .bind(binding.level,binding.word_id,e.asset_id));
      }
    }
    const result=await env.DB.batch(statements);
    if (result.some(r=>Number(r?.meta?.changes || 0)!==1)) return response({error:'conflict'},409);
    return response({ok:true,processed:entries.length-skipped,skipped,next_offset:offset+entries.length<batch.entries.length?offset+entries.length:null});
  } catch { return response({error:'import_failed'},409); }
}
