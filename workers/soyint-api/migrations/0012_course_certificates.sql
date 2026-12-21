-- CRT: private final exam attempts, completion policies, completions, and certificates.
-- No threshold is preconfigured; course completion and issuance remain unavailable
-- until an authenticated Founder explicitly approves a policy.
CREATE TABLE IF NOT EXISTS course_completion_policies (
  level INTEGER PRIMARY KEY CHECK(level BETWEEN 1 AND 4),
  threshold_percent INTEGER NOT NULL CHECK(threshold_percent BETWEEN 1 AND 100),
  approved_by TEXT NOT NULL REFERENCES admin_users(id),
  approved_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS final_exam_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  bank_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('in_progress','submitted','expired')),
  questions_json TEXT NOT NULL CHECK(json_valid(questions_json) AND json_type(questions_json)='array'),
  result_json TEXT CHECK(result_json IS NULL OR (json_valid(result_json) AND json_type(result_json)='object')),
  score INTEGER CHECK(score IS NULL OR score >= 0),
  total INTEGER CHECK(total IS NULL OR total > 0),
  threshold_percent INTEGER CHECK(threshold_percent IS NULL OR threshold_percent BETWEEN 1 AND 100),
  passed INTEGER CHECK(passed IS NULL OR passed IN (0,1)),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  submitted_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS final_exam_one_active_user_idx
  ON final_exam_attempts(user_id) WHERE status='in_progress';
CREATE INDEX IF NOT EXISTS final_exam_user_history_idx
  ON final_exam_attempts(user_id,level,created_at DESC);

CREATE TABLE IF NOT EXISTS course_completions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  final_exam_attempt_id TEXT NOT NULL UNIQUE REFERENCES final_exam_attempts(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK(score >= 0),
  total INTEGER NOT NULL CHECK(total > 0),
  threshold_percent INTEGER NOT NULL CHECK(threshold_percent BETWEEN 1 AND 100),
  completed_at INTEGER NOT NULL,
  UNIQUE(user_id,level)
);
CREATE INDEX IF NOT EXISTS course_completions_user_idx
  ON course_completions(user_id,completed_at DESC);

CREATE TABLE IF NOT EXISTS learner_certificates (
  id TEXT PRIMARY KEY,
  verification_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_completion_id TEXT NOT NULL UNIQUE REFERENCES course_completions(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  issued_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'issued' CHECK(status IN ('issued','revoked')),
  revoked_at INTEGER,
  revoked_by TEXT REFERENCES admin_users(id),
  revocation_reason TEXT,
  template_version TEXT NOT NULL,
  CHECK((status='issued' AND revoked_at IS NULL AND revoked_by IS NULL AND revocation_reason IS NULL)
     OR (status='revoked' AND revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND length(revocation_reason)>0))
);
CREATE INDEX IF NOT EXISTS learner_certificates_user_idx
  ON learner_certificates(user_id,issued_at DESC);
CREATE INDEX IF NOT EXISTS learner_certificates_public_idx
  ON learner_certificates(verification_id,status);

CREATE TABLE IF NOT EXISTS certificate_events (
  id TEXT PRIMARY KEY,
  certificate_id TEXT NOT NULL REFERENCES learner_certificates(id) ON DELETE CASCADE,
  actor_admin_id TEXT REFERENCES admin_users(id),
  event TEXT NOT NULL CHECK(event IN ('issued','revoked')),
  reason TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(certificate_id,event)
);
CREATE INDEX IF NOT EXISTS certificate_events_certificate_idx
  ON certificate_events(certificate_id,created_at DESC);
