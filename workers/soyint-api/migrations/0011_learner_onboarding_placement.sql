-- UNI/TST: additive onboarding state and private placement attempts.
-- Existing users are marked complete to avoid forcing a duplicate onboarding flow.
CREATE TABLE IF NOT EXISTS learner_onboarding (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','test_pending','test_in_progress','test_complete','completed')),
  current_proficiency TEXT,
  current_level INTEGER CHECK(current_level IS NULL OR current_level BETWEEN 1 AND 4),
  recommended_level INTEGER CHECK(recommended_level IS NULL OR recommended_level BETWEEN 1 AND 4),
  selected_level INTEGER CHECK(selected_level IS NULL OR selected_level BETWEEN 1 AND 4),
  test_skipped INTEGER NOT NULL DEFAULT 0 CHECK(test_skipped IN (0,1)),
  score INTEGER,
  total INTEGER,
  attempt_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER
);

CREATE TABLE IF NOT EXISTS placement_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_level INTEGER NOT NULL CHECK(target_level BETWEEN 1 AND 4),
  bank_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('in_progress','completed','expired')),
  questions_json TEXT NOT NULL CHECK(json_valid(questions_json) AND json_type(questions_json)='array'),
  result_json TEXT CHECK(result_json IS NULL OR (json_valid(result_json) AND json_type(result_json)='object')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS placement_one_active_attempt_per_user_idx
  ON placement_attempts(user_id) WHERE status='in_progress';
CREATE INDEX IF NOT EXISTS placement_user_history_idx
  ON placement_attempts(user_id,created_at DESC);

INSERT OR IGNORE INTO learner_onboarding(user_id,status,current_level,selected_level,test_skipped,created_at,updated_at,completed_at)
  SELECT id,'completed',CAST(hsk_level AS INTEGER),CAST(hsk_level AS INTEGER),0,created_at,updated_at,updated_at FROM users;
