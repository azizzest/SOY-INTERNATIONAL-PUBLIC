-- SLM persistence is additive. Legacy progress and course evidence remain intact.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS slm_vocabulary (
  word_id TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
);
CREATE TABLE IF NOT EXISTS slm_vocabulary_aliases (
  source_word_id TEXT PRIMARY KEY, canonical_word_id TEXT NOT NULL REFERENCES slm_vocabulary(word_id),
  source_level INTEGER NOT NULL CHECK(source_level BETWEEN 1 AND 6),
  CHECK(source_word_id<>canonical_word_id)
);
CREATE TABLE IF NOT EXISTS slm_curriculum_memberships (
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 6),
  word_id TEXT NOT NULL REFERENCES slm_vocabulary(word_id),
  ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
  PRIMARY KEY(level,word_id), UNIQUE(level,ordinal)
);
CREATE TABLE IF NOT EXISTS slm_lessons (
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 6),
  lesson_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
  title_en TEXT NOT NULL, title_ru TEXT NOT NULL, title_tg TEXT NOT NULL,
  PRIMARY KEY(level,lesson_id), UNIQUE(level,ordinal)
);
CREATE TABLE IF NOT EXISTS slm_lesson_words (
  level INTEGER NOT NULL, lesson_id TEXT NOT NULL, word_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
  PRIMARY KEY(level,lesson_id,word_id), UNIQUE(level,lesson_id,ordinal),
  FOREIGN KEY(level,lesson_id) REFERENCES slm_lessons(level,lesson_id) ON DELETE CASCADE,
  FOREIGN KEY(level,word_id) REFERENCES slm_curriculum_memberships(level,word_id)
);

CREATE TABLE IF NOT EXISTS slm_assessment_attempts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 6), lesson_id TEXT,
  kind TEXT NOT NULL CHECK(kind IN ('initial','delayed','recovery','final_exam')),
  status TEXT NOT NULL CHECK(status IN ('in_progress','submitted','expired')),
  idempotency_key TEXT NOT NULL, result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),
  passed INTEGER CHECK(passed IS NULL OR passed IN (0,1)),
  created_at INTEGER NOT NULL, submitted_at INTEGER,
  UNIQUE(user_id,idempotency_key), UNIQUE(id,user_id), UNIQUE(id,user_id,level,lesson_id),
  FOREIGN KEY(level,lesson_id) REFERENCES slm_lessons(level,lesson_id)
);
CREATE INDEX IF NOT EXISTS slm_assessment_owner_idx ON slm_assessment_attempts(user_id,level,kind,created_at);
CREATE TABLE IF NOT EXISTS slm_assessment_word_results (
  attempt_id TEXT NOT NULL REFERENCES slm_assessment_attempts(id) ON DELETE CASCADE,
  word_id TEXT NOT NULL REFERENCES slm_vocabulary(word_id),
  section TEXT NOT NULL CHECK(section IN ('hanzi_translation','pinyin_hanzi','independent_writing')),
  passed INTEGER NOT NULL CHECK(passed IN (0,1)), result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),
  PRIMARY KEY(attempt_id,word_id,section)
);

CREATE TABLE IF NOT EXISTS slm_vocabulary_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL, word_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'NOT_STARTED' CHECK(state IN ('NOT_STARTED','LEARNING','MASTERED','NEEDS_REVIEW')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0), updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,level,word_id),
  FOREIGN KEY(level,word_id) REFERENCES slm_curriculum_memberships(level,word_id)
);
CREATE INDEX IF NOT EXISTS slm_progress_owner_idx ON slm_vocabulary_progress(user_id,level,state);

CREATE TABLE IF NOT EXISTS slm_learning_sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_key TEXT NOT NULL, level INTEGER NOT NULL, lesson_id TEXT NOT NULL,
  current_word_id TEXT, section TEXT CHECK(section IS NULL OR section IN ('hanzi_translation','pinyin_hanzi','independent_writing')),
  question_position INTEGER NOT NULL DEFAULT 0 CHECK(question_position >= 0),
  answers_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(answers_json) AND json_type(answers_json)='array'),
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress','completed','abandoned')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(user_id,client_key),
  FOREIGN KEY(level,lesson_id) REFERENCES slm_lessons(level,lesson_id),
  FOREIGN KEY(level,lesson_id,current_word_id) REFERENCES slm_lesson_words(level,lesson_id,word_id)
);
CREATE INDEX IF NOT EXISTS slm_sessions_resume_idx ON slm_learning_sessions(user_id,status,updated_at DESC);
CREATE TABLE IF NOT EXISTS slm_writing_attempts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL, word_id TEXT NOT NULL, session_id TEXT REFERENCES slm_learning_sessions(id) ON DELETE SET NULL,
  mode TEXT NOT NULL CHECK(mode IN ('guided','independent')), idempotency_key TEXT NOT NULL,
  input_json TEXT NOT NULL CHECK(json_valid(input_json)), result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),
  created_at INTEGER NOT NULL, UNIQUE(user_id,idempotency_key),
  FOREIGN KEY(level,word_id) REFERENCES slm_curriculum_memberships(level,word_id)
);

CREATE TABLE IF NOT EXISTS slm_retention_schedules (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, level INTEGER NOT NULL,
  lesson_id TEXT NOT NULL, initial_attempt_id TEXT NOT NULL UNIQUE REFERENCES slm_assessment_attempts(id),
  first_passed_at INTEGER NOT NULL, eligible_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','in_progress','completed')),
  delayed_attempt_id TEXT UNIQUE REFERENCES slm_assessment_attempts(id),
  PRIMARY KEY(user_id,level,lesson_id), CHECK(eligible_at=first_passed_at+604800),
  FOREIGN KEY(level,lesson_id) REFERENCES slm_lessons(level,lesson_id),
  FOREIGN KEY(initial_attempt_id,user_id,level,lesson_id) REFERENCES slm_assessment_attempts(id,user_id,level,lesson_id)
);
CREATE TRIGGER IF NOT EXISTS slm_retention_time_immutable
BEFORE UPDATE OF first_passed_at,eligible_at,initial_attempt_id ON slm_retention_schedules
WHEN NEW.first_passed_at<>OLD.first_passed_at OR NEW.eligible_at<>OLD.eligible_at OR NEW.initial_attempt_id<>OLD.initial_attempt_id
BEGIN SELECT RAISE(ABORT,'retention_schedule_immutable'); END;
CREATE TRIGGER IF NOT EXISTS slm_retention_requires_initial_pass
BEFORE INSERT ON slm_retention_schedules
WHEN NOT EXISTS (
 SELECT 1 FROM slm_assessment_attempts a WHERE a.id=NEW.initial_attempt_id AND a.user_id=NEW.user_id
 AND a.level=NEW.level AND a.lesson_id=NEW.lesson_id AND a.kind='initial' AND a.status='submitted'
 AND a.passed=1 AND a.submitted_at=NEW.first_passed_at AND NEW.eligible_at=NEW.first_passed_at+604800
)
BEGIN SELECT RAISE(ABORT,'retention_requires_initial_pass'); END;

CREATE TABLE IF NOT EXISTS slm_recovery_pool (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, level INTEGER NOT NULL,
  word_id TEXT NOT NULL, added_at INTEGER NOT NULL, last_recovery_lesson_id TEXT,
  PRIMARY KEY(user_id,level,word_id),
  FOREIGN KEY(level,word_id) REFERENCES slm_curriculum_memberships(level,word_id)
);
CREATE TABLE IF NOT EXISTS slm_recovery_lessons (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('available','in_progress','completed')),
  created_at INTEGER NOT NULL, completed_at INTEGER, UNIQUE(user_id,level,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS slm_recovery_one_active_idx ON slm_recovery_lessons(user_id,level) WHERE status IN ('available','in_progress');
CREATE TABLE IF NOT EXISTS slm_recovery_lesson_words (
  recovery_lesson_id TEXT NOT NULL REFERENCES slm_recovery_lessons(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL, level INTEGER NOT NULL, word_id TEXT NOT NULL,
  PRIMARY KEY(recovery_lesson_id,word_id),
  FOREIGN KEY(user_id,level,word_id) REFERENCES slm_recovery_pool(user_id,level,word_id)
);
CREATE TABLE IF NOT EXISTS slm_recovery_attempts (
  id TEXT PRIMARY KEY, recovery_lesson_id TEXT NOT NULL REFERENCES slm_recovery_lessons(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, level INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('in_progress','submitted','expired')),
  result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)), passed INTEGER CHECK(passed IS NULL OR passed IN (0,1)),
  created_at INTEGER NOT NULL, submitted_at INTEGER,
  UNIQUE(user_id,idempotency_key), UNIQUE(id,user_id),
  FOREIGN KEY(user_id,level,recovery_lesson_id) REFERENCES slm_recovery_lessons(user_id,level,id)
);

CREATE TABLE IF NOT EXISTS slm_final_exams (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 6), idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('in_progress','submitted','expired')),
  selected_words_json TEXT NOT NULL CHECK(json_valid(selected_words_json)),
  result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)), passed INTEGER CHECK(passed IS NULL OR passed IN (0,1)),
  created_at INTEGER NOT NULL, submitted_at INTEGER, retry_after INTEGER,
  UNIQUE(user_id,idempotency_key), UNIQUE(id,user_id)
);
CREATE TABLE IF NOT EXISTS slm_certificate_eligibility (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, level INTEGER NOT NULL,
  exam_id TEXT NOT NULL UNIQUE REFERENCES slm_final_exams(id), eligible_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('eligible','issued','revoked')),
  PRIMARY KEY(user_id,level)
);
CREATE TABLE IF NOT EXISTS slm_certificates (
  id TEXT PRIMARY KEY, certificate_number TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, level INTEGER NOT NULL,
  exam_id TEXT NOT NULL UNIQUE REFERENCES slm_final_exams(id), recipient_name TEXT NOT NULL,
  result_json TEXT NOT NULL CHECK(json_valid(result_json)), issued_at INTEGER NOT NULL,
  UNIQUE(user_id,level)
);

CREATE TRIGGER IF NOT EXISTS slm_certificate_eligibility_requires_verified_exam
BEFORE INSERT ON slm_certificate_eligibility
WHEN NOT EXISTS (SELECT 1 FROM slm_final_exams e WHERE e.id=NEW.exam_id AND e.user_id=NEW.user_id AND e.level=NEW.level AND e.status='submitted' AND e.passed=1)
BEGIN SELECT RAISE(ABORT,'certificate_requires_verified_exam'); END;
CREATE TRIGGER IF NOT EXISTS slm_certificate_issue_requires_eligibility
BEFORE INSERT ON slm_certificates
WHEN NOT EXISTS (SELECT 1 FROM slm_certificate_eligibility c JOIN slm_final_exams e ON e.id=c.exam_id WHERE c.user_id=NEW.user_id AND c.level=NEW.level AND c.status='eligible' AND e.id=NEW.exam_id AND e.status='submitted' AND e.passed=1)
BEGIN SELECT RAISE(ABORT,'certificate_requires_verified_eligibility'); END;
CREATE TRIGGER IF NOT EXISTS slm_certificate_fields_immutable
BEFORE UPDATE ON slm_certificates
BEGIN SELECT RAISE(ABORT,'certificate_immutable'); END;

-- Only the server-side delayed-assessment path can create MASTERED state.
CREATE TRIGGER IF NOT EXISTS slm_mastery_requires_delayed_pass
BEFORE INSERT ON slm_vocabulary_progress
WHEN NEW.state='MASTERED' AND NOT EXISTS (
 SELECT 1 FROM slm_assessment_attempts a JOIN slm_assessment_word_results r ON r.attempt_id=a.id
 WHERE a.user_id=NEW.user_id AND a.level=NEW.level AND a.kind='delayed' AND a.status='submitted' AND a.passed=1
 AND r.word_id=NEW.word_id AND r.section='independent_writing' AND r.passed=1
 AND (SELECT COUNT(DISTINCT r2.section) FROM slm_assessment_word_results r2 WHERE r2.attempt_id=a.id AND r2.word_id=NEW.word_id AND r2.passed=1)=3
)
BEGIN SELECT RAISE(ABORT,'mastery_requires_delayed_assessment'); END;
CREATE TRIGGER IF NOT EXISTS slm_review_insert_requires_delayed_result
BEFORE INSERT ON slm_vocabulary_progress
WHEN NEW.state='NEEDS_REVIEW' AND NOT EXISTS (
 SELECT 1 FROM slm_assessment_attempts a JOIN slm_assessment_word_results r ON r.attempt_id=a.id
 WHERE a.user_id=NEW.user_id AND a.level=NEW.level AND a.kind='delayed' AND a.status='submitted'
 AND r.word_id=NEW.word_id AND r.passed=0
)
BEGIN SELECT RAISE(ABORT,'review_state_requires_delayed_assessment'); END;
CREATE TRIGGER IF NOT EXISTS slm_mastery_update_requires_delayed_pass
BEFORE UPDATE OF state ON slm_vocabulary_progress
WHEN NEW.state='MASTERED' AND NOT EXISTS (
 SELECT 1 FROM slm_assessment_attempts a JOIN slm_assessment_word_results r ON r.attempt_id=a.id
 WHERE a.user_id=NEW.user_id AND a.level=NEW.level AND a.kind='delayed' AND a.status='submitted' AND a.passed=1
 AND r.word_id=NEW.word_id AND r.section='independent_writing' AND r.passed=1
 AND (SELECT COUNT(DISTINCT r2.section) FROM slm_assessment_word_results r2 WHERE r2.attempt_id=a.id AND r2.word_id=NEW.word_id AND r2.passed=1)=3
)
BEGIN SELECT RAISE(ABORT,'mastery_requires_delayed_assessment'); END;

CREATE TRIGGER IF NOT EXISTS slm_progress_state_transition
BEFORE UPDATE OF state ON slm_vocabulary_progress
WHEN NEW.state<>OLD.state AND NOT (
 (OLD.state='NOT_STARTED' AND NEW.state='LEARNING') OR
 (OLD.state='LEARNING' AND NEW.state='NEEDS_REVIEW') OR
 (OLD.state='MASTERED' AND NEW.state='NEEDS_REVIEW') OR
 (OLD.state='NEEDS_REVIEW' AND NEW.state IN ('LEARNING','MASTERED')) OR
 (OLD.state='LEARNING' AND NEW.state='MASTERED')
)
BEGIN SELECT RAISE(ABORT,'invalid_progress_transition'); END;
CREATE TRIGGER IF NOT EXISTS slm_review_state_requires_delayed_result
BEFORE UPDATE OF state ON slm_vocabulary_progress
WHEN NEW.state='NEEDS_REVIEW' AND NOT EXISTS (
 SELECT 1 FROM slm_assessment_attempts a JOIN slm_assessment_word_results r ON r.attempt_id=a.id
 WHERE a.user_id=NEW.user_id AND a.level=NEW.level AND a.kind='delayed' AND a.status='submitted'
 AND r.word_id=NEW.word_id AND r.passed=0
)
BEGIN SELECT RAISE(ABORT,'review_state_requires_delayed_assessment'); END;
