import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { learnerProgressCount } from '../src/slm-progress-count.js';
import { handleSlmApi } from '../src/slm.js';

test('progress summaries initialize once and stay accurate across changes and owners', async () => {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE slm_vocabulary_progress(user_id TEXT,level INTEGER,word_id TEXT,PRIMARY KEY(user_id,level,word_id));
    INSERT INTO users VALUES('a'),('b');
    INSERT INTO slm_vocabulary_progress VALUES('a',1,'w1'),('a',1,'w2'),('b',1,'w1');`);
  sql.exec(readFileSync(new URL('../migrations/0056_learner_progress_counts.sql',import.meta.url),'utf8'));
  const DB = {
    prepare(text) { let values=[]; return { bind(...v){values=v;return this;}, run(){return sql.prepare(text).run(...values);}, all(){return {results:sql.prepare(text).all(...values)};} }; },
    batch(items) { sql.exec('BEGIN'); try { const result=items.map(x=>x.all());sql.exec('COMMIT');return result; } catch(e){sql.exec('ROLLBACK');throw e;} }
  };
  assert.equal(await learnerProgressCount(DB,'a',1),2);
  assert.equal(await learnerProgressCount(DB,'b',1),1);
  sql.exec("INSERT INTO slm_vocabulary_progress VALUES('a',1,'w3'); DELETE FROM slm_vocabulary_progress WHERE user_id='a' AND word_id='w1';");
  assert.equal(await learnerProgressCount(DB,'a',1),2);
  sql.exec("UPDATE slm_vocabulary_progress SET level=2 WHERE user_id='a' AND word_id='w3';");
  assert.equal(await learnerProgressCount(DB,'a',1),1);
  assert.equal(await learnerProgressCount(DB,'a',2),1);
  assert.equal(await learnerProgressCount(DB,'b',1),1);
  const url=new URL('https://example.test/api/v1/slm/progress/summary?level=2');
  const response=await handleSlmApi(new Request(url),{DB},{row:{id:'a',verified_at:1,hsk_level:1}},url);
  assert.equal(response.status,404);
  const allowed=new URL('https://example.test/api/v1/slm/progress/summary?level=1');
  const mine=await handleSlmApi(new Request(allowed),{DB},{row:{id:'a',verified_at:1,hsk_level:1}},allowed);
  assert.deepEqual(await mine.json(),{count:1});
  const other=await handleSlmApi(new Request(allowed),{DB},{row:{id:'b',verified_at:1,hsk_level:1}},allowed);
  assert.deepEqual(await other.json(),{count:1});

  sql.close();
});

test('progress pages use bounded owner-scoped keyset pagination', async () => {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`CREATE TABLE slm_vocabulary_progress(
    user_id TEXT,level INTEGER,word_id TEXT,state TEXT,revision INTEGER,updated_at INTEGER,
    PRIMARY KEY(user_id,level,word_id));`);
  const insert = sql.prepare('INSERT INTO slm_vocabulary_progress VALUES(?,1,?,\'LEARNING\',1,1)');
  for (const owner of ['a','b']) for (let i=0;i<102;i++) insert.run(owner, 'WORD-'+String(i).padStart(6,'0'));
  const DB = { prepare(text) { let values=[]; return {
    bind(...v){values=v;return this;},
    all(){return {results:sql.prepare(text).all(...values)};}
  }; } };
  const fetchPage = async (cursor, owner='a', level=1) => {
    const url = new URL('https://example.test/api/v1/slm/progress/page');
    url.searchParams.set('level',String(level));
    if(cursor)url.searchParams.set('cursor',cursor);
    return handleSlmApi(new Request(url),{DB},{row:{id:owner,verified_at:1,hsk_level:1}},url);
  };
  const first=await (await fetchPage()).json();
  assert.equal(first.progress.length,50);
  assert.equal(first.next_cursor,'WORD-000049');
  const second=await (await fetchPage(first.next_cursor)).json();
  const last=await (await fetchPage(second.next_cursor)).json();
  assert.equal(second.progress.length,50);
  assert.equal(last.progress.length,2);
  assert.equal(last.next_cursor,null);
  assert.equal((await fetchPage(null,'a',2)).status,400);
  assert.equal((await fetchPage('x'.repeat(129))).status,400);
  sql.exec("DELETE FROM slm_vocabulary_progress WHERE user_id='a'");
  assert.equal((await (await fetchPage()).json()).progress.length,0);
  assert.equal((await (await fetchPage(null,'b')).json()).progress.length,50);
  const plan=sql.prepare('EXPLAIN QUERY PLAN SELECT level,word_id,state,revision,updated_at FROM slm_vocabulary_progress WHERE user_id=? AND level=? AND word_id>? ORDER BY word_id LIMIT 51').all('b',1,'');
  assert.ok(plan.some(row=>/SEARCH.*INDEX/.test(row.detail)));
  sql.close();
});
