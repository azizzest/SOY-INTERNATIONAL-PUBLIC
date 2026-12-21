import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handleListeningPractice } from '../src/listening-practice.js';
test('listening practice is authenticated, level scoped, paginated and private', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('CREATE TABLE slm_curriculum_memberships(level INTEGER,word_id TEXT,PRIMARY KEY(level,word_id)); CREATE TABLE slm_lesson_words(level INTEGER,lesson_id TEXT,word_id TEXT,ordinal INTEGER);');
  sqlite.exec(readFileSync(new URL('../migrations/0053_listening_practice.sql',import.meta.url),'utf8'));
  sqlite.exec("INSERT INTO slm_curriculum_memberships VALUES(1,'WORD-000001');");
  sqlite.prepare("INSERT INTO slm_listening_practice_assets(asset_id,kind,text,sha256,bytes,media_type,storage_key,object_etag,batch_sha256,release_scope,pronunciation_verified) VALUES(?,?,?,?,?,?,?,?,?,'non_graded_practice',0)").run('a'.repeat(32),'sentence','测试','b'.repeat(64),3,'audio/mpeg','private-key','etag','c'.repeat(64));
  sqlite.prepare('INSERT INTO slm_listening_practice_words VALUES(?,?,?)').run(1,'WORD-000001','a'.repeat(32));
  sqlite.exec("INSERT INTO slm_lesson_words VALUES(1,'hsk-1-lesson-001','WORD-000001',0);");
  for (let level=2;level<=4;level++) {
    const id=String(level).repeat(32), word='WORD-00000'+level;
    sqlite.prepare('INSERT INTO slm_curriculum_memberships VALUES(?,?)').run(level,word);
    sqlite.prepare(`INSERT INTO slm_listening_practice_assets(asset_id,kind,text,sha256,bytes,media_type,storage_key,object_etag,batch_sha256,release_scope,pronunciation_verified) VALUES(?,?,?,?,?,?,?,?,?,'non_graded_practice',0)`).run(id,'sentence','测试','b'.repeat(64),3,'audio/mpeg','key-'+level,'etag','c'.repeat(64));
    sqlite.prepare('INSERT INTO slm_listening_practice_words VALUES(?,?,?)').run(level,word,id);
    sqlite.prepare('INSERT INTO slm_lesson_words VALUES(?,?,?,?)').run(level,'hsk-'+level+'-lesson-001',word,0);
  }
  const DB={prepare(sql){let args=[];return {bind(...v){args=v;return this;},async first(){return sqlite.prepare(sql).get(...args);},async all(){return {results:sqlite.prepare(sql).all(...args)};}};}};
  const env={DB,LISTENING_PRACTICE_ENABLED:'true',AUDIO:{async get(){return {size:3,etag:'etag',customMetadata:{sha256:'b'.repeat(64)},body:new Uint8Array([1,2,3])};}}};
  const current={row:{verified_at:1,hsk_level:1}};
  const call=(suffix,who=current)=>handleListeningPractice(new Request('https://example.test'),env,who,new URL('https://example.test/api/v1/slm/listening-practice'+suffix));
  const manifest=await (await call('?level=1&lesson_id=hsk-1-lesson-001')).json();
  assert.equal(manifest.entries.length,1);assert.deepEqual(manifest.entries[0].word_ids,['WORD-000001']);
  for (let level=2;level<=4;level++) {
    const result=await call('?level='+level+'&lesson_id=hsk-'+level+'-lesson-001');
    assert.equal(result.status,200);
    assert.deepEqual((await result.json()).entries[0].word_ids,['WORD-00000'+level]);
    assert.equal((await call('/'+String(level).repeat(32))).status,200);
  }
  assert.equal((await call('?level=2&word_id=WORD-000001')).status,200);
  assert.equal((await call('?level=5&word_id=WORD-000001')).status,404);
  assert.equal((await call('/'+'a'.repeat(32),{row:{verified_at:0}})).status,404);
  const stream=await call('/'+'a'.repeat(32));assert.equal(stream.status,200);assert.match(stream.headers.get('cache-control'),/no-store/);
  sqlite.close();
});
