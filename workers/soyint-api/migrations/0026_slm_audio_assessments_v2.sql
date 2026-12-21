-- Additive, disabled-by-default audio and assessment-v2 storage.
-- Historical three-part attempts and their schedule/certificate inputs remain untouched.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS slm_audio_assets (
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  word_id TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
  byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND 2000000),
  media_type TEXT NOT NULL CHECK(media_type IN ('audio/mpeg','audio/mp4','audio/ogg','audio/wav','audio/webm')),
  language TEXT NOT NULL DEFAULT 'zh' CHECK(language IN ('zh','cmn')),
  pronunciation_type TEXT NOT NULL CHECK(pronunciation_type IN ('lexical','contextual')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','verified','published','archived')),
  verified_at INTEGER,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(level,word_id),
  FOREIGN KEY(level,word_id) REFERENCES slm_curriculum_memberships(level,word_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS slm_assessment_v2_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  lesson_id TEXT,
  kind TEXT NOT NULL CHECK(kind IN ('initial','delayed','recovery','final_exam')),
  format_version INTEGER NOT NULL DEFAULT 2 CHECK(format_version=2),
  status TEXT NOT NULL CHECK(status IN ('in_progress','submitted','expired')),
  idempotency_key TEXT NOT NULL,
  section TEXT NOT NULL CHECK(section IN ('hanzi_translation','pinyin_hanzi','independent_writing','listening')),
  question_position INTEGER NOT NULL DEFAULT 0 CHECK(question_position>=0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  state_json TEXT NOT NULL CHECK(json_valid(state_json)),
  passed INTEGER CHECK(passed IS NULL OR passed IN (0,1)),
  created_at INTEGER NOT NULL,
  submitted_at INTEGER,
  UNIQUE(user_id,idempotency_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS slm_assessment_v2_active_idx
  ON slm_assessment_v2_attempts(user_id,level,kind) WHERE status='in_progress';
CREATE INDEX IF NOT EXISTS slm_assessment_v2_owner_idx
  ON slm_assessment_v2_attempts(user_id,level,kind,created_at DESC);

CREATE TABLE IF NOT EXISTS slm_assessment_v2_retention_schedules (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  lesson_id TEXT NOT NULL,
  initial_attempt_id TEXT NOT NULL UNIQUE REFERENCES slm_assessment_v2_attempts(id) ON DELETE RESTRICT,
  first_passed_at INTEGER NOT NULL,
  eligible_at INTEGER NOT NULL CHECK(eligible_at=first_passed_at+604800),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','in_progress','completed')),
  delayed_attempt_id TEXT UNIQUE REFERENCES slm_assessment_v2_attempts(id) ON DELETE RESTRICT,
  PRIMARY KEY(user_id,level,lesson_id)
);

CREATE TABLE IF NOT EXISTS slm_assessment_v2_audio_grants (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES slm_assessment_v2_attempts(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  word_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  fetched_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS slm_assessment_v2_grant_owner_idx
  ON slm_assessment_v2_audio_grants(user_id,attempt_id,expires_at);

CREATE TABLE IF NOT EXISTS slm_audio_access_log (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  word_id TEXT NOT NULL,
  requested_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS slm_audio_access_owner_idx
  ON slm_audio_access_log(user_id,requested_at DESC);

CREATE TRIGGER IF NOT EXISTS slm_assessment_v2_format_immutable
BEFORE UPDATE OF format_version ON slm_assessment_v2_attempts
WHEN NEW.format_version <> OLD.format_version
BEGIN SELECT RAISE(ABORT,'assessment format version is immutable'); END;
