ALTER TABLE slm_assessment_attempts ADD COLUMN section TEXT CHECK(section IS NULL OR section IN ('hanzi_translation','pinyin_hanzi','independent_writing'));
ALTER TABLE slm_assessment_attempts ADD COLUMN question_position INTEGER NOT NULL DEFAULT 0 CHECK(question_position >= 0);
ALTER TABLE slm_assessment_attempts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0);
