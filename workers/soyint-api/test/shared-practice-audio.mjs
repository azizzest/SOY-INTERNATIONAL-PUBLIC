import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

test('shared practice objects preserve existing rows and release guards', () => {
  const db = new DatabaseSync(':memory:');
  const migration = name => db.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE slm_curriculum_memberships(level INTEGER,word_id TEXT,PRIMARY KEY(level,word_id));');
  for (const name of ['0026_slm_audio_assessments_v2.sql','0037_audio_release_acceptance.sql','0038_audio_signed_review_acceptance.sql']) migration(name);
  db.exec("INSERT INTO slm_curriculum_memberships VALUES(1,'WORD-000001'),(1,'WORD-000002'),(1,'WORD-000003')");
  const hash = 'a'.repeat(64);
  function insert(word, length = 10) {
    const acceptance = JSON.stringify({schema_version:3,release_scope:'non_graded_practice',pronunciation_verified:false,graded_eligible:false,
      sha256:hash,level:1,word_id:word,batch_sha256:hash,r2_upload_receipt_sha256:hash,founder_attestation_sha256:hash,
      corpus_manifest_sha256:hash,canonical_mappings_sha256:hash,technical_qa:'PASS_AFINFO_MP3_24000HZ_MONO'});
    db.prepare("INSERT INTO slm_audio_assets(level,word_id,storage_key,content_sha256,byte_length,media_type,language,pronunciation_type,status,verified_at,created_at,acceptance_json,release_scope,pronunciation_verified) VALUES(1,?,?,?,?,'audio/mpeg','zh','lexical','published',1,1,?,'non_graded_practice',0)")
      .run(word,'corpus/v1/sha256/'+hash+'.mp3',hash,length,acceptance);
  }
  insert('WORD-000001');
  migration('0054_shared_practice_audio_objects.sql');
  migration('0055_preserve_audio_upsert.sql');
  insert('WORD-000002');
  assert.equal(db.prepare('SELECT count(*) AS n FROM slm_audio_assets').get().n,2);
  assert.throws(()=>insert('WORD-000003',11),/shared_object_conflict/);
  assert.throws(()=>db.exec('DELETE FROM slm_audio_assets'),/mapping_immutable/);
  assert.throws(()=>db.exec("UPDATE slm_audio_assets SET release_scope='graded'"),/scope_immutable/);
  db.exec(`INSERT INTO slm_audio_assets(level,word_id,storage_key,content_sha256,byte_length,media_type,language,pronunciation_type,status,created_at,release_scope)
    VALUES(1,'WORD-000003','graded-key',${"'" + hash + "'"},10,'audio/mpeg','zh','lexical','draft',1,'graded');`);
  db.exec(`INSERT INTO slm_audio_assets(level,word_id,storage_key,content_sha256,byte_length,media_type,language,pronunciation_type,status,created_at,release_scope)
    VALUES(1,'WORD-000003','graded-key',${"'" + hash + "'"},10,'audio/mpeg','zh','lexical','draft',1,'graded')
    ON CONFLICT(level,word_id) DO UPDATE SET word_id=excluded.word_id;`);
  db.close();
});
