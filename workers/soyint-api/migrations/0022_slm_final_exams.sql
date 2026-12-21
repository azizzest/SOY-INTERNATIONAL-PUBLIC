-- Resumable, single-active SLM final examination attempts.
ALTER TABLE slm_final_exams ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0);
ALTER TABLE slm_final_exams ADD COLUMN section TEXT CHECK(section IS NULL OR section IN ('hanzi_translation','pinyin_hanzi','independent_writing'));
ALTER TABLE slm_final_exams ADD COLUMN question_position INTEGER NOT NULL DEFAULT 0 CHECK(question_position >= 0);
CREATE UNIQUE INDEX IF NOT EXISTS slm_final_exam_one_active_idx
  ON slm_final_exams(user_id,level) WHERE status='in_progress';
