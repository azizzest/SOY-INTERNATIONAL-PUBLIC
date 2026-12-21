import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { practiceReceipts } from '../src/slm-writing-practice.js';
import { HANDWRITING_VERSION } from '../src/slm-handwriting.js';

test('word-scoped receipts match session receipts and use the lookup index', async () => {
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec('CREATE TABLE slm_writing_attempts(user_id TEXT,session_id TEXT,word_id TEXT,mode TEXT,result_json TEXT,created_at INTEGER,id INTEGER PRIMARY KEY); CREATE TABLE slm_progression_events(attempt_id INTEGER,stage INTEGER)');
  sqlite.exec(readFileSync('migrations/0059_writing_receipt_lookup.sql','utf8'));
  const insert=sqlite.prepare('INSERT INTO slm_writing_attempts(user_id,session_id,word_id,mode,result_json,created_at) VALUES(?,?,?,?,?,?)');
  const grade=outcome=>JSON.stringify({version:HANDWRITING_VERSION,outcome});
  for(const row of [
    ['u','s','a','guided',grade('passed'),1],['u','s','a','guided',grade('passed'),2],
    ['u','s','a','independent',grade('skipped'),3],['u','s','b','guided',grade('passed'),4],
    ['other','s','a','guided',grade('passed'),5],['u','other','a','guided',grade('passed'),6]
  ]) insert.run(...row);
  sqlite.exec('INSERT INTO slm_progression_events VALUES(1,1),(2,2)');
  const db={prepare(sql){return {bind(...args){return {all:()=>({results:sqlite.prepare(sql).all(...args)})}}}}};
  const all=await practiceReceipts(db,'u','s'),one=await practiceReceipts(db,'u','s','a');
  assert.deepEqual(one.a,all.a);assert.deepEqual(one.a,{guided:2,independent:'skipped'});
  assert.deepEqual(Object.keys(one),['a']);assert.equal((await practiceReceipts(db,'u','s','missing')).missing,undefined);
  const plan=sqlite.prepare('EXPLAIN QUERY PLAN SELECT word_id,mode,result_json FROM slm_writing_attempts WHERE user_id=? AND session_id=? AND word_id=? AND result_json IS NOT NULL ORDER BY created_at,rowid').all('u','s','a');
  assert.ok(plan.some(x=>x.detail.includes('slm_writing_receipt_lookup_idx')));
  sqlite.close();
});
