import { PRIVATE_IDS } from '../src/release-private-data.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

test('source-bound lead remains provisional and private', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE admin_universities(id TEXT PRIMARY KEY,public_visible INTEGER);
    CREATE TABLE university_programs(id TEXT PRIMARY KEY,university_id TEXT);
    CREATE TABLE university_program_code_registry(internal_program_id TEXT,university_id TEXT,soy_program_code TEXT);
    CREATE TABLE university_program_source_provenance(program_id TEXT,provenance_json TEXT);
    CREATE TABLE university_identity_assessments(university_id TEXT PRIMARY KEY,identity_status TEXT,evidence_json TEXT,evidence_sha256 TEXT,reviewed_by TEXT,reviewed_at INTEGER,updated_at INTEGER);
    INSERT INTO admin_universities VALUES('${PRIVATE_IDS[13]}',0);
    INSERT INTO university_programs VALUES('p1','${PRIVATE_IDS[13]}'),('p2','${PRIVATE_IDS[13]}');
    INSERT INTO university_program_code_registry VALUES('p1','${PRIVATE_IDS[13]}','${PRIVATE_IDS[11]}'),('p2','${PRIVATE_IDS[13]}','${PRIVATE_IDS[12]}');
    INSERT INTO university_program_source_provenance VALUES('p1','{"source_row":57}'),('p2','{"source_row":57}');
  `);
  const sql = readFileSync('migrations/0048_record_provisional_institution_evidence.sql','utf8');
  db.exec(sql);
  assert.equal(db.prepare('SELECT identity_status FROM university_identity_assessments').get().identity_status,'provisional');
  assert.equal(db.prepare('SELECT public_visible FROM admin_universities').get().public_visible,0);
  db.exec(sql);
  assert.equal(db.prepare('SELECT count(*) n FROM university_identity_assessments').get().n,1);
  db.close();
});
