import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const migration=readFileSync(new URL('../migrations/0044_link_confirmed_university_profiles.sql',import.meta.url),'utf8');
function fixture() {
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE admin_universities(id TEXT PRIMARY KEY,name_en TEXT,source_reference_json TEXT,updated_at INTEGER);
    CREATE TABLE university_identity_assessments(university_id TEXT PRIMARY KEY,identity_status TEXT);
    INSERT INTO admin_universities VALUES
      ('UNI-000001','Qingdao University of Science and Technology',NULL,1),
      ('UNI-000002','Shandong Normal University',NULL,1),
      ('UNI-000003','Zhejiang Gongshang University',NULL,1),('other','Other',NULL,1);
    INSERT INTO university_identity_assessments VALUES ('UNI-000001','verified'),('UNI-000002','verified'),('UNI-000003','verified');`);
  return db;
}
test('links only confirmed profiles to official sources',()=>{
  const db=fixture();db.exec(migration);
  const rows=db.prepare('SELECT id,source_reference_json FROM admin_universities ORDER BY id').all();
  assert.ok(rows.slice(0,3).every(r=>JSON.parse(r.source_reference_json).url.startsWith('https://')));
  assert.equal(rows[3].source_reference_json,null);db.close();
});
test('refuses to replace an existing profile source',()=>{
  const db=fixture();db.exec("UPDATE admin_universities SET source_reference_json='{}' WHERE id='UNI-000002'");
  assert.throws(()=>db.exec(migration),/CHECK constraint failed/);
  assert.equal(db.prepare("SELECT source_reference_json FROM admin_universities WHERE id='UNI-000001'").get().source_reference_json,null);db.close();
});
