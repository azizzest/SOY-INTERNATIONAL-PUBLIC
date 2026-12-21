-- Server-issued, single-use challenges and immutable graded writing receipts.
CREATE TABLE slm_writing_challenges (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES slm_learning_sessions(id) ON DELETE CASCADE,
  word_id TEXT NOT NULL, idempotency_key TEXT NOT NULL, expires_at INTEGER NOT NULL,
  stage INTEGER NOT NULL CHECK(stage BETWEEN 1 AND 3),
  UNIQUE(user_id,idempotency_key)
);
CREATE TABLE slm_progression_events (
  attempt_id TEXT PRIMARY KEY REFERENCES slm_writing_attempts(id) ON DELETE CASCADE,
  challenge_id TEXT NOT NULL UNIQUE REFERENCES slm_writing_challenges(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, session_id TEXT NOT NULL REFERENCES slm_learning_sessions(id) ON DELETE CASCADE,
  word_id TEXT NOT NULL, stage INTEGER CHECK(stage BETWEEN 1 AND 3),
  trace_hash TEXT, CHECK((stage IS NULL AND trace_hash IS NULL) OR (stage IS NOT NULL AND length(trace_hash)=64))
);
CREATE UNIQUE INDEX slm_progression_stage ON slm_progression_events(session_id,word_id,stage) WHERE stage IS NOT NULL;
CREATE UNIQUE INDEX slm_progression_trace ON slm_progression_events(user_id,trace_hash) WHERE trace_hash IS NOT NULL;
CREATE TRIGGER slm_progression_validate BEFORE INSERT ON slm_progression_events BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM slm_writing_challenges c
    JOIN slm_writing_attempts a ON a.id=NEW.attempt_id
    JOIN slm_learning_sessions s ON s.id=c.session_id
    WHERE c.id=NEW.challenge_id AND c.user_id=NEW.user_id AND c.session_id=NEW.session_id
      AND c.word_id=NEW.word_id AND c.expires_at>=unixepoch()
      AND c.stage=1+(SELECT COUNT(*) FROM slm_progression_events e
        WHERE e.session_id=NEW.session_id AND e.word_id=NEW.word_id AND e.stage IS NOT NULL)
      AND (NEW.stage IS NULL OR NEW.stage=c.stage)
      AND json_extract(a.result_json,'$.version')='slm-median-1'
      AND a.user_id=c.user_id AND a.session_id=c.session_id AND a.word_id=c.word_id
      AND a.idempotency_key=c.idempotency_key AND a.mode='guided'
      AND s.user_id=c.user_id AND s.current_word_id=c.word_id AND s.status='in_progress' AND s.progression_version=1
      AND ((json_extract(a.result_json,'$.outcome')='passed' AND NEW.stage IS NOT NULL)
        OR (json_extract(a.result_json,'$.outcome')='failed' AND NEW.stage IS NULL))
  ) THEN RAISE(ABORT,'invalid_progression_challenge') END;
  SELECT CASE WHEN NEW.stage IS NOT NULL AND NEW.stage != 1 + (
    SELECT COUNT(*) FROM slm_progression_events WHERE session_id=NEW.session_id AND word_id=NEW.word_id AND stage IS NOT NULL
  ) THEN RAISE(ABORT,'invalid_progression_stage') END;
END;
CREATE TRIGGER slm_progression_no_update BEFORE UPDATE ON slm_progression_events BEGIN
  SELECT RAISE(ABORT,'immutable_progression');
END;

ALTER TABLE slm_final_exams ADD COLUMN progression_version INTEGER;

ALTER TABLE slm_assessment_attempts ADD COLUMN progression_version INTEGER;
DROP INDEX IF EXISTS slm_final_exam_one_active_idx;
CREATE UNIQUE INDEX slm_final_exam_one_active_idx ON slm_final_exams(user_id,level)
  WHERE status='in_progress' AND progression_version=1;

-- Keep legacy schedules and attempts intact. Only newly verified attempts can
-- establish a schedule in this namespace.
CREATE TABLE slm_verified_retention_schedules (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL, lesson_id TEXT NOT NULL,
  initial_attempt_id TEXT NOT NULL UNIQUE REFERENCES slm_assessment_attempts(id) ON DELETE CASCADE,
  first_passed_at INTEGER NOT NULL, eligible_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','in_progress','completed')),
  delayed_attempt_id TEXT UNIQUE REFERENCES slm_assessment_attempts(id) ON DELETE SET NULL,
  PRIMARY KEY(user_id,level,lesson_id), CHECK(eligible_at=first_passed_at+604800)
);
CREATE TRIGGER slm_verified_schedule_insert BEFORE INSERT ON slm_verified_retention_schedules
WHEN NOT EXISTS(SELECT 1 FROM slm_assessment_attempts a WHERE a.id=NEW.initial_attempt_id
  AND a.user_id=NEW.user_id AND a.level=NEW.level AND a.lesson_id=NEW.lesson_id
  AND a.kind='initial' AND a.status='submitted' AND a.passed=1 AND a.progression_version=1
  AND a.submitted_at=NEW.first_passed_at)
BEGIN SELECT RAISE(ABORT,'verified_initial_required'); END;
CREATE TRIGGER slm_verified_schedule_immutable BEFORE UPDATE OF initial_attempt_id,first_passed_at,eligible_at
ON slm_verified_retention_schedules BEGIN SELECT RAISE(ABORT,'verified_schedule_immutable'); END;

ALTER TABLE slm_learning_sessions ADD COLUMN progression_version INTEGER;
