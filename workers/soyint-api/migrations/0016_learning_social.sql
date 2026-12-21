-- v0.1.4 additions. Historical mastery and issued certificates remain intact.
CREATE TABLE IF NOT EXISTS current_vocabulary_mastery (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  word_id TEXT NOT NULL REFERENCES curriculum_words(word_id),
  mastered INTEGER NOT NULL CHECK(mastered IN (0,1)),
  evidence_attempt_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,level,word_id)
);
INSERT OR IGNORE INTO current_vocabulary_mastery(user_id,level,word_id,mastered,evidence_attempt_id,updated_at)
SELECT m.user_id,m.level,m.word_id,1,m.evidence_attempt_id,m.mastered_at
FROM course_vocabulary_mastery m
JOIN course_vocabulary_attempts a ON a.id=m.evidence_attempt_id AND a.user_id=m.user_id AND a.level=m.level AND a.status='submitted'
WHERE m.evidence_attempt_id IS NOT NULL
  AND EXISTS(SELECT 1 FROM json_each(a.result_json,'$.mastered') j WHERE json_extract(j.value,'$.word_id')=m.word_id);
CREATE INDEX IF NOT EXISTS current_vocabulary_mastery_level_idx ON current_vocabulary_mastery(user_id,level,mastered);

CREATE TABLE IF NOT EXISTS learner_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  public_code TEXT UNIQUE,
  share_statistics INTEGER NOT NULL DEFAULT 0 CHECK(share_statistics IN (0,1)),
  share_telegram INTEGER NOT NULL DEFAULT 0 CHECK(share_telegram IN (0,1)),
  telegram_user_id TEXT UNIQUE,
  telegram_username TEXT,
  telegram_verified_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS learning_activity (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('vocabulary','lesson','writing','review','exam','radicals')),
  source_id TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,source_kind,source_id)
);
CREATE INDEX IF NOT EXISTS learning_activity_user_time_idx ON learning_activity(user_id,occurred_at DESC);

CREATE TABLE IF NOT EXISTS review_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  word_ids_json TEXT NOT NULL CHECK(json_valid(word_ids_json) AND json_type(word_ids_json)='array'),
  cursor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK(status IN ('in_progress','completed','expired')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS review_sessions_user_idx ON review_sessions(user_id,level,status,expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS review_sessions_active_idx ON review_sessions(user_id,level) WHERE status='in_progress';
CREATE TABLE IF NOT EXISTS review_attempts (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES review_sessions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  status TEXT NOT NULL CHECK(status IN ('in_progress','submitted','expired')),
  questions_json TEXT NOT NULL CHECK(json_valid(questions_json)),
  result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  submitted_at INTEGER
);
CREATE INDEX IF NOT EXISTS review_attempts_user_idx ON review_attempts(user_id,level,status,expires_at);

CREATE TABLE IF NOT EXISTS friend_requests (
  id TEXT PRIMARY KEY,
  requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined','cancelled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK(requester_id<>recipient_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS friend_requests_pending_pair_idx ON friend_requests(requester_id,recipient_id) WHERE status='pending';
CREATE UNIQUE INDEX IF NOT EXISTS friend_requests_pending_unordered_idx ON friend_requests(min(requester_id,recipient_id),max(requester_id,recipient_id)) WHERE status='pending';
CREATE INDEX IF NOT EXISTS friend_requests_recipient_idx ON friend_requests(recipient_id,status,created_at DESC);
CREATE TABLE IF NOT EXISTS friendships (
  user_low TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_high TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(user_low,user_high),
  CHECK(user_low<user_high)
);
CREATE TABLE IF NOT EXISTS friend_blocks (
  blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(blocker_id,blocked_id),
  CHECK(blocker_id<>blocked_id)
);
CREATE TABLE IF NOT EXISTS telegram_link_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge_hash TEXT NOT NULL UNIQUE,
  code_hash TEXT,
  telegram_user_id TEXT,
  telegram_username TEXT,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS telegram_link_challenges_user_idx ON telegram_link_challenges(user_id,expires_at);
