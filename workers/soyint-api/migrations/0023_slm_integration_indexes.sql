-- SLM-10: support final-exam eligibility and Profile certificate reads without
-- per-lesson query fan-out. All indexes are additive and preserve history.
CREATE INDEX IF NOT EXISTS slm_sessions_lesson_completion_idx
  ON slm_learning_sessions(user_id,level,lesson_id,status);
CREATE INDEX IF NOT EXISTS slm_assessment_lesson_pass_idx
  ON slm_assessment_attempts(user_id,level,lesson_id,kind,status,passed);
CREATE INDEX IF NOT EXISTS slm_final_exam_history_idx
  ON slm_final_exams(user_id,level,status,submitted_at DESC);
CREATE INDEX IF NOT EXISTS slm_certificate_profile_idx
  ON slm_certificates(user_id,issued_at DESC);
