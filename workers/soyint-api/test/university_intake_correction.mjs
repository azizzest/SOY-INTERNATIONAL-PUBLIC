import { PRIVATE_IDS } from '../src/release-private-data.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const migration = readFileSync(new URL('../migrations/0042_correct_published_spring_intakes.sql', import.meta.url), 'utf8');
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE admin_universities(id TEXT PRIMARY KEY,name_en TEXT);
    CREATE TABLE university_programs(id TEXT PRIMARY KEY,university_id TEXT,status TEXT);
    CREATE TABLE university_program_code_registry(soy_program_code TEXT,internal_program_id TEXT);
    CREATE TABLE university_program_intakes(id TEXT PRIMARY KEY,university_id TEXT,program_id TEXT,intake_label TEXT,intake_start TEXT,application_deadline TEXT,availability_status TEXT,verification_status TEXT,source_reference TEXT,deadline_timezone TEXT,verified_at TEXT,updated_at INTEGER);
    CREATE TABLE university_applications(id TEXT PRIMARY KEY,program_ref TEXT);
    INSERT INTO admin_universities VALUES ('a','Shandong Normal University'),('b','Qingdao University of Science and Technology');
    INSERT INTO university_programs VALUES ('1','a','Published'),('2','b','Published'),('3','b','Published'),('4','b','Published');
    INSERT INTO university_program_code_registry VALUES ('${PRIVATE_IDS[8]}','1'),('${PRIVATE_IDS[9]}','2'),('${PRIVATE_IDS[10]}','3'),('OTHER','4');
    INSERT INTO university_program_intakes(id,university_id,program_id,intake_label,availability_status,verification_status) VALUES ('1','a','1','','open','verified'),('2','b','2','','open','verified'),('3','b','3','','open','verified'),('4','b','4','','open','verified');
    INSERT INTO university_applications VALUES ('application','1');`);
  return db;
}
test('corrects only the three documented expired intakes without changing applications', () => {
  const db=fixture();
  db.exec(migration);
  const rows=db.prepare('SELECT * FROM university_program_intakes ORDER BY id').all();
  assert.deepEqual(rows.slice(0,3).map(r=>r.application_deadline),['2026-11-15','2026-11-30','2026-11-30']);
  assert.ok(rows.slice(0,3).every(r=>r.availability_status==='closed' && r.deadline_timezone==='Asia/Shanghai' && r.source_reference && r.verified_at));
  assert.equal(rows[3].availability_status,'open');
  assert.equal(db.prepare('SELECT program_ref FROM university_applications').get().program_ref,'1');
  db.close();
});
test('refuses to overwrite changed or missing source rows', () => {
  const db=fixture();
  db.exec("UPDATE university_program_intakes SET intake_label='Changed' WHERE id='2'");
  assert.throws(()=>db.exec(migration),/CHECK constraint failed/);
  assert.equal(db.prepare("SELECT availability_status FROM university_program_intakes WHERE id='1'").get().availability_status,'open');
  db.close();
});

test('restores attributed fees without changing existing records', () => {
  const db=fixture();
  db.exec(`CREATE TABLE university_program_fees(id TEXT PRIMARY KEY,university_id TEXT,program_id TEXT,fee_type TEXT,presence_status TEXT,amount REAL,currency TEXT,fee_period TEXT,verification_status TEXT,conditions_json TEXT,source_reference TEXT,created_at INTEGER,updated_at INTEGER,verified_at TEXT);`);
  const fees=readFileSync(new URL('../migrations/0043_restore_official_language_fees.sql',import.meta.url),'utf8');
  db.exec(fees);
  const rows=db.prepare('SELECT * FROM university_program_fees').all();
  assert.equal(rows.length,7);
  assert.ok(rows.every(r=>r.verification_status==='verified' && r.source_reference.startsWith('https://') && r.verified_at));
  assert.deepEqual(rows.filter(r=>r.program_id==='1' && r.fee_type==='tuition').map(r=>r.amount).sort((a,b)=>a-b),[7400,14000]);
  assert.equal(rows.filter(r=>r.program_id==='4').length,0);
  assert.equal(db.prepare('SELECT program_ref FROM university_applications').get().program_ref,'1');
  assert.throws(()=>db.exec(fees),/CHECK constraint failed/);
  db.close();
});
