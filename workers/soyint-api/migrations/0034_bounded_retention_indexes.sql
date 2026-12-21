-- Support bounded expiry cleanup without scanning all authentication/session
-- and attempt history as those tables grow. Index-only and data-preserving.
CREATE INDEX IF NOT EXISTS rate_limits_window_cleanup_idx
  ON rate_limits(window_start, key);
CREATE INDEX IF NOT EXISTS sessions_expiry_cleanup_idx
  ON sessions(expires_at, token_hash);
CREATE INDEX IF NOT EXISTS action_tokens_expiry_cleanup_idx
  ON action_tokens(expires_at, used_at, token_hash);
CREATE INDEX IF NOT EXISTS action_tokens_used_cleanup_idx
  ON action_tokens(used_at, expires_at, token_hash);
CREATE INDEX IF NOT EXISTS placement_attempts_expiry_cleanup_idx
  ON placement_attempts(status, expires_at, id);
CREATE INDEX IF NOT EXISTS review_attempts_expiry_cleanup_idx
  ON review_attempts(status, expires_at, id);
CREATE INDEX IF NOT EXISTS course_lesson_attempts_expiry_cleanup_idx
  ON course_lesson_attempts(status, expires_at, id);
CREATE INDEX IF NOT EXISTS course_vocabulary_attempts_expiry_cleanup_idx
  ON course_vocabulary_attempts(status, expires_at, id);
CREATE INDEX IF NOT EXISTS course_writing_attempts_expiry_cleanup_idx
  ON course_writing_attempts(status, expires_at, id);
CREATE INDEX IF NOT EXISTS final_exam_attempts_expiry_cleanup_idx
  ON final_exam_attempts(status, expires_at, id);
CREATE INDEX IF NOT EXISTS slm_final_exams_expiry_cleanup_idx
  ON slm_final_exams(status, created_at, id);
CREATE INDEX IF NOT EXISTS slm_assessment_attempts_expiry_cleanup_idx
  ON slm_assessment_attempts(status, created_at, id);
CREATE INDEX IF NOT EXISTS slm_learning_sessions_abandoned_cleanup_idx
  ON slm_learning_sessions(status, updated_at, id);
