import { CANONICAL_AUDIO_WORD_ID } from './canonical-audio-word-id.js';

const reply = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' }
});
const path = '/api/v1/slm/listening-practice';
export async function handleListeningPractice(request, env, current, url) {
  if (url.pathname !== path && !url.pathname.startsWith(path + '/')) return null;
  if (request.method !== 'GET' || env.LISTENING_PRACTICE_ENABLED !== 'true' || !env.AUDIO
      || !current?.row?.verified_at) return reply({ error: 'audio_unavailable' }, 404);
  // Non-graded practice is available for all published levels.
  const maxLevel = 4;
  if (url.pathname === path + '/characters') {
    const cursor=url.searchParams.get('cursor') || '';
    if (cursor && !/^[a-f0-9]{32}$/.test(cursor)) return reply({error:'audio_unavailable'},404);
    const rows=await env.DB.prepare(`SELECT asset_id,kind,text,sha256,bytes,media_type FROM slm_listening_practice_assets WHERE standalone=1 AND kind='character' AND asset_id>? ORDER BY asset_id LIMIT 51`).bind(cursor).all();
    const list=rows.results || [], entries=list.slice(0,50).map(e=>({...e,word_ids:[],character_codepoints:[...e.text].map(c=>'U+'+c.codePointAt(0).toString(16).toUpperCase()),url:path+'/'+e.asset_id}));
    return reply({schema_version:1,entries,next_cursor:list.length>50?entries.at(-1).asset_id:null});
  }
  const assetId = url.pathname.slice(path.length + 1);
  if (url.pathname !== path) {
    if (!/^[a-f0-9]{32}$/.test(assetId) || url.search) return reply({ error: 'audio_unavailable' }, 404);
    const row = await env.DB.prepare(`SELECT a.* FROM slm_listening_practice_assets a
      WHERE a.asset_id=? AND a.release_scope='non_graded_practice' AND a.pronunciation_verified=0
      AND (a.standalone=1 OR EXISTS(SELECT 1 FROM slm_listening_practice_words w WHERE w.asset_id=a.asset_id AND w.level<=?))`).bind(assetId,maxLevel).first();
    if (!row) return reply({ error: 'audio_unavailable' }, 404);
    const object = await env.AUDIO.get(row.storage_key);
    if (!object || object.size !== row.bytes || object.etag !== row.object_etag) return reply({ error: 'audio_unavailable' }, 404);
    return new Response(object.body, { headers: { 'content-type': row.media_type, 'content-length': String(row.bytes),
      'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
  }
  const level = Number(url.searchParams.get('level')), word = url.searchParams.get('word_id'),
    lesson = url.searchParams.get('lesson_id'), cursor = url.searchParams.get('cursor') || '';
  if (!Number.isInteger(level) || level < 1 || level > maxLevel || Boolean(word) === Boolean(lesson)
      || (word && !CANONICAL_AUDIO_WORD_ID.test(word))
      || (lesson && !new RegExp('^hsk-' + level + '-(?:lesson|v2-lesson)-[0-9]{3}$').test(lesson))
      || (cursor && !/^[a-f0-9]{32}$/.test(cursor))) return reply({ error: 'audio_unavailable' }, 404);
  const rows = word
    ? await env.DB.prepare(`SELECT DISTINCT a.asset_id,a.kind,a.text,a.sha256,a.bytes,a.media_type,
        (SELECT json_group_array(word_id) FROM (SELECT word_id FROM slm_listening_practice_words WHERE asset_id=a.asset_id AND level=w.level ORDER BY word_id LIMIT 100)) AS refs FROM slm_listening_practice_words w
        JOIN slm_listening_practice_assets a ON a.asset_id=w.asset_id
        WHERE w.level=? AND w.word_id=? AND w.asset_id>? AND a.release_scope='non_graded_practice' AND a.pronunciation_verified=0
        ORDER BY w.asset_id LIMIT 51`).bind(level,word,cursor).all()
    : await env.DB.prepare(`SELECT DISTINCT a.asset_id,a.kind,a.text,a.sha256,a.bytes,a.media_type,
        (SELECT json_group_array(word_id) FROM (SELECT word_id FROM slm_listening_practice_words WHERE asset_id=a.asset_id AND level=l.level ORDER BY word_id LIMIT 100)) AS refs FROM slm_lesson_words l
        JOIN slm_listening_practice_words w ON w.level=l.level AND w.word_id=l.word_id
        JOIN slm_listening_practice_assets a ON a.asset_id=w.asset_id
        WHERE l.level=? AND l.lesson_id=? AND w.asset_id>? AND a.release_scope='non_graded_practice' AND a.pronunciation_verified=0
        ORDER BY w.asset_id LIMIT 51`).bind(level,lesson,cursor).all();
  const list = rows.results || [], entries = list.slice(0,50);
  for (const entry of entries) {
    entry.word_ids = JSON.parse(entry.refs || '[]');
    delete entry.refs;
    entry.character_codepoints = entry.kind === 'character' ? [...entry.text].map(c => 'U+' + c.codePointAt(0).toString(16).toUpperCase()) : [];
    entry.url = path + '/' + entry.asset_id;
  }
  return reply({ schema_version: 1, entries, next_cursor: list.length > 50 ? entries.at(-1).asset_id : null });
}
