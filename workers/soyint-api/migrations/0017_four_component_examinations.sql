-- Versioned SOY Learning Method assessment attempts. Existing exam, review,
-- mastery, completion, and certificate rows are intentionally untouched.
CREATE TABLE IF NOT EXISTS four_component_exam_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  lesson_id TEXT,
  stage TEXT NOT NULL CHECK(stage IN ('initial','delayed','final')),
  rule_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('in_progress','submitted','expired')),
  questions_json TEXT NOT NULL CHECK(json_valid(questions_json) AND json_type(questions_json)='array'),
  answers_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(answers_json) AND json_type(answers_json)='object'),
  play_counts_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(play_counts_json) AND json_type(play_counts_json)='object'),
  result_json TEXT CHECK(result_json IS NULL OR (json_valid(result_json) AND json_type(result_json)='object')),
  score INTEGER CHECK(score IS NULL OR score >= 0),
  total INTEGER CHECK(total IS NULL OR total > 0),
  threshold_percent INTEGER CHECK(threshold_percent IS NULL OR threshold_percent BETWEEN 1 AND 100),
  passed INTEGER CHECK(passed IS NULL OR passed IN (0,1)),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  submitted_at INTEGER,
  CHECK((stage='final' AND lesson_id IS NULL) OR (stage!='final' AND lesson_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS four_component_exam_active_user_idx
  ON four_component_exam_attempts(user_id,level,COALESCE(lesson_id,''),stage)
  WHERE status='in_progress';
CREATE INDEX IF NOT EXISTS four_component_exam_history_idx
  ON four_component_exam_attempts(user_id,level,stage,lesson_id,created_at DESC);
CREATE INDEX IF NOT EXISTS four_component_exam_pass_idx
  ON four_component_exam_attempts(user_id,level,stage,lesson_id,passed,submitted_at DESC);
