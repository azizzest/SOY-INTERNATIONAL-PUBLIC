import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const migrationsDir=resolve('migrations');
const migrations=readdirSync(migrationsDir)
  .filter(name=>/^\d{4}_.+\.sql$/.test(name))
  .sort();

test('complete numbered migration chain restores synthetic account and learning rows from isolated SQLite copy',()=>{
  const directory=mkdtempSync(join(tmpdir(),'chai-soy-recovery-'));
  const livePath=join(directory,'isolated.sqlite'),backupPath=join(directory,'isolated-backup.sqlite');
  let live;
  try{
    assert.ok(migrations.includes('0059_writing_receipt_lookup.sql'));
    assert.ok(migrations.includes('0057_source_catalogue_v2.sql'));
    assert.ok(migrations.includes('0058_regular_lesson_counts.sql'));
    assert.ok(migrations.includes('0045_university_private_source_applications.sql'));
    assert.ok(migrations.includes('0042_correct_published_spring_intakes.sql'));
    assert.ok(migrations.includes('0043_restore_official_language_fees.sql'));
    assert.ok(migrations.includes('0044_link_confirmed_university_profiles.sql'));
    assert.ok(migrations.includes('0032_email_change_tokens.sql'));
    assert.ok(migrations.includes('0033_university_program_catalog_types.sql'));
    assert.ok(migrations.includes('0040_university_completeness_v2.sql'));
    assert.ok(migrations.includes('0041_university_completeness_source_targets.sql'));
    live=new DatabaseSync(livePath);
    live.exec('PRAGMA foreign_keys=ON');
    for(const name of migrations)live.exec(readFileSync(resolve(migrationsDir,name),'utf8'));

    const at=1_800_000_000,user='SYNTHETIC-RECOVERY-USER',word='SYNTHETIC-RECOVERY-WORD';
    const membershipOrdinal=live.prepare('SELECT COALESCE(MAX(ordinal),-1)+1 AS n FROM slm_curriculum_memberships WHERE level=1').get().n;
    const lessonOrdinal=live.prepare('SELECT COALESCE(MAX(ordinal),-1)+1 AS n FROM slm_lessons WHERE level=1').get().n;
    live.prepare('INSERT INTO users(id,email,password_hash,password_salt,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
      .run(user,'recovery@example.invalid','fixture-hash','fixture-salt','Synthetic Recovery',at,at);
    live.prepare('INSERT INTO progress(user_id,item_id,mode,payload_json,revision,updated_at) VALUES(?,?,?,?,?,?)')
      .run(user,'legacy-item','writing','{"state":"complete"}',7,at);
    live.prepare('INSERT INTO slm_vocabulary(word_id,payload_json) VALUES(?,?)')
      .run(word,JSON.stringify({word_id:word,hanzi:'你好',pinyin:'nǐ hǎo'}));
    live.prepare('INSERT INTO slm_curriculum_memberships(level,word_id,ordinal,public_payload_json) VALUES(1,?,?,?)')
      .run(word,membershipOrdinal,JSON.stringify({word_id:word,hanzi:'你好',pinyin:'nǐ hǎo'}));
    live.prepare('INSERT INTO slm_lessons(level,lesson_id,ordinal,title_en,title_ru,title_tg) VALUES(1,?,?,?,?,?)')
      .run('synthetic-recovery-lesson',lessonOrdinal,'Synthetic','Тестовый','Санҷишӣ');
    live.prepare('INSERT INTO slm_lesson_words(level,lesson_id,word_id,ordinal) VALUES(1,?,?,0)')
      .run('synthetic-recovery-lesson',word);
    live.prepare('INSERT INTO slm_vocabulary_progress(user_id,level,word_id,state,revision,updated_at) VALUES(?,1,?,\'LEARNING\',3,?)')
      .run(user,word,at);
    live.prepare('INSERT INTO slm_learning_sessions(id,user_id,client_key,level,lesson_id,current_word_id,question_position,answers_json,revision,created_at,updated_at) VALUES(?,?,?,1,?,?,0,\'[]\',4,?,?)')
      .run('synthetic-recovery-session',user,'synthetic-device','synthetic-recovery-lesson',word,at,at);
    live.prepare('INSERT INTO email_change_tokens(token_hash,user_id,new_email,expires_at,created_at) VALUES(?,?,?,?,?)')
      .run('synthetic-token-digest',user,'pending@example.invalid',at+3600,at);

    assert.equal(live.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(live.prepare('PRAGMA foreign_key_check').all(),[]);
    live.close();live=null;
    copyFileSync(livePath,backupPath);

    const restored=new DatabaseSync(backupPath);
    try{
      restored.exec('PRAGMA foreign_keys=ON');
      assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(),[]);
      assert.deepEqual({...restored.prepare('SELECT id,email FROM users WHERE id=?').get(user)},{id:user,email:'recovery@example.invalid'});
      assert.deepEqual({...restored.prepare('SELECT item_id,mode,payload_json,revision FROM progress WHERE user_id=?').get(user)},{item_id:'legacy-item',mode:'writing',payload_json:'{"state":"complete"}',revision:7});
      assert.equal(restored.prepare('SELECT state,revision FROM slm_vocabulary_progress WHERE user_id=? AND word_id=?').get(user,word).state,'LEARNING');
      assert.equal(restored.prepare('SELECT id,revision FROM slm_learning_sessions WHERE user_id=? AND client_key=?').get(user,'synthetic-device').id,'synthetic-recovery-session');
      assert.equal(restored.prepare('SELECT new_email FROM email_change_tokens WHERE user_id=?').get(user).new_email,'pending@example.invalid');
    }finally{restored.close();}
  }finally{
    live?.close();
    rmSync(directory,{recursive:true,force:true});
  }
});
