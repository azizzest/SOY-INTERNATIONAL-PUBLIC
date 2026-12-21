import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

test('only verified universities set the benchmark and changes refresh every visibility', () => {
  const db=new DatabaseSync(':memory:'), dir=resolve('migrations');
  for (const file of readdirSync(dir).filter(n=>/^\d{4}_.+\.sql$/.test(n)).sort())
    db.exec(readFileSync(resolve(dir,file),'utf8'));
  db.exec("INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,created_at,updated_at) VALUES('owner','owner@example.invalid','x','x','Founder','x',1,1)");
  const university=db.prepare("INSERT INTO admin_universities(id,public_id,name,status,author_admin_id,created_at,updated_at) VALUES(?,?,?,'Published','owner',1,1)");
  for (const id of ['a','b','unidentified']) university.run(id,'public-'+id,id);
  const seed=db.prepare('INSERT INTO university_completeness_seed_rows(university_id,source_row,source_sha256,presence_json) VALUES(?,?,?,?)');
  seed.run('a',2,'1'.repeat(64),JSON.stringify({tuition:1,requirements:1}));
  seed.run('unidentified',3,'1'.repeat(64),JSON.stringify({descriptor:1,type:1,location:1,intake:1,deadline:1,duration:1,tuition:1,requirements:1,age:1,scholarship:1,accommodation:1,fees:1}));
  const identity=db.prepare("INSERT INTO university_identity_assessments(university_id,identity_status,evidence_json,evidence_sha256,updated_at) VALUES(?,?,?, ?,1)");
  const evidence=JSON.stringify({origin:'pinned_recovery_evidence'});
  identity.run('b','verified',evidence,'2'.repeat(64));
  const visibility=id=>db.prepare('SELECT public_visible FROM admin_universities WHERE id=?').get(id).public_visible;
  const score=id=>db.prepare('SELECT score,benchmark_score FROM university_completeness_v2 WHERE id=?').get(id);
  assert.equal(score('b').benchmark_score,15);
  assert.equal(visibility('b'),1);
  assert.equal(visibility('unidentified'),0);
  identity.run('a','verified',evidence,'3'.repeat(64));
  assert.equal(score('b').benchmark_score,35);
  assert.equal(score('b').score,42);
  assert.equal(visibility('a'),1);
  assert.equal(visibility('b'),0);
  db.prepare("UPDATE university_identity_assessments SET identity_status='disputed' WHERE university_id='a'").run();
  assert.equal(score('b').benchmark_score,15);
  assert.equal(visibility('a'),0);
  assert.equal(visibility('b'),1);
  db.close();
});

test('catalogue-sized multi-field writes refresh visibility once per transaction', () => {
  const db=new DatabaseSync(':memory:'), dir=resolve('migrations');
  const files=readdirSync(dir).filter(n=>/^\d{4}_.+\.sql$/.test(n)).sort();
  for(const file of files) db.exec(readFileSync(resolve(dir,file),'utf8'));
  db.exec("INSERT INTO admin_users(id,email,password_hash,password_salt,role,mfa_secret_ciphertext,created_at,updated_at) VALUES('owner','owner@example.invalid','x','x','Founder','x',1,1)");
  const university=db.prepare("INSERT INTO admin_universities(id,public_id,name,status,author_admin_id,created_at,updated_at) VALUES(?,?,?,'Published','owner',1,1)");
  const program=db.prepare("INSERT INTO university_programs(id,university_id,name,program_type,degree_level,status,created_at,updated_at,catalog_type) VALUES(?,?,'','language','language','Draft',1,1,'language')");
  const seed=db.prepare('INSERT INTO university_completeness_seed_rows VALUES(?,?,?,?)');
  const translations=db.prepare("INSERT INTO university_translation_source_targets VALUES(?,?,?,?,?,'draft_translation')");
  const sha=n=>n.toString(16).padStart(64,'0');
  db.exec('BEGIN');
  for(let i=0;i<82;i++) {
    university.run('fixture-u'+i,'fixture-public'+i,'Fixture '+i);
    seed.run('fixture-u'+i,i+2,sha(1),JSON.stringify({descriptor:1,type:1,location:1,intake:1,deadline:1,duration:1,tuition:1,requirements:1,age:1,scholarship:1,accommodation:1,fees:1}));
  }
  for(let i=0;i<190;i++) {
    program.run('fixture-p'+i,'fixture-u'+(i%82));
    for(const locale of ['en','ru','tj']) translations.run(sha(1),'fixture-p'+i,locale,sha(i+1),sha(i+2));
  }
  db.exec("UPDATE university_completeness_refresh SET suspended=0,revision=revision+1 WHERE id=1; COMMIT");
  const revision=()=>db.prepare('SELECT revision FROM university_completeness_refresh WHERE id=1').get().revision;
  const before=revision();
  db.exec('BEGIN; UPDATE university_completeness_refresh SET suspended=1 WHERE id=1');
  const update=db.prepare("UPDATE university_programs SET catalog_type='language' WHERE id=?");
  for(let i=0;i<25;i++) update.run('fixture-p'+i);
  assert.equal(revision(),before);
  db.exec('UPDATE university_completeness_refresh SET suspended=0,revision=revision+1 WHERE id=1; COMMIT');
  assert.equal(revision(),before+1);
  assert.equal(db.prepare('SELECT count(*) n FROM university_completeness_refresh WHERE suspended=1').get().n,0);
  db.exec('BEGIN; UPDATE university_completeness_refresh SET suspended=1 WHERE id=1; ROLLBACK');
  assert.equal(db.prepare('SELECT suspended FROM university_completeness_refresh WHERE id=1').get().suspended,0);
  db.close();
});
