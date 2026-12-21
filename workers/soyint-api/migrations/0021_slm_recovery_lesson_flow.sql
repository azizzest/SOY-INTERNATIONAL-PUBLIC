-- SLM-08: identify generated lessons and retain their word associations after
-- words leave the active recovery pool through successful delayed retention.
ALTER TABLE slm_lessons ADD COLUMN is_recovery INTEGER NOT NULL DEFAULT 0
  CHECK(is_recovery IN (0,1));

CREATE TABLE slm_recovery_lesson_words_v21 (
  recovery_lesson_id TEXT NOT NULL REFERENCES slm_recovery_lessons(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  level INTEGER NOT NULL,
  word_id TEXT NOT NULL,
  PRIMARY KEY(recovery_lesson_id,word_id),
  FOREIGN KEY(user_id,level,recovery_lesson_id)
    REFERENCES slm_recovery_lessons(user_id,level,id) ON DELETE CASCADE,
  FOREIGN KEY(level,word_id)
    REFERENCES slm_curriculum_memberships(level,word_id)
);
INSERT INTO slm_recovery_lesson_words_v21(recovery_lesson_id,user_id,level,word_id)
  SELECT recovery_lesson_id,user_id,level,word_id FROM slm_recovery_lesson_words;
DROP TABLE slm_recovery_lesson_words;
ALTER TABLE slm_recovery_lesson_words_v21 RENAME TO slm_recovery_lesson_words;

CREATE INDEX slm_recovery_pool_generation_idx
  ON slm_recovery_pool(user_id,level,added_at,word_id);
