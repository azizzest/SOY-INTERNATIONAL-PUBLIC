-- SLM-07: delayed mastery is word-scoped even when the lesson aggregate fails.
DROP TRIGGER IF EXISTS slm_mastery_requires_delayed_pass;
DROP TRIGGER IF EXISTS slm_mastery_update_requires_delayed_pass;

CREATE TRIGGER slm_mastery_requires_delayed_pass
BEFORE INSERT ON slm_vocabulary_progress
WHEN NEW.state='MASTERED' AND NOT EXISTS (
 SELECT 1 FROM slm_assessment_attempts a JOIN slm_assessment_word_results r ON r.attempt_id=a.id
 WHERE a.user_id=NEW.user_id AND a.level=NEW.level AND a.kind='delayed' AND a.status='submitted'
 AND r.word_id=NEW.word_id AND r.section='independent_writing' AND r.passed=1
 AND (SELECT COUNT(DISTINCT r2.section) FROM slm_assessment_word_results r2 WHERE r2.attempt_id=a.id AND r2.word_id=NEW.word_id AND r2.passed=1)=3
)
BEGIN SELECT RAISE(ABORT,'mastery_requires_delayed_assessment'); END;

CREATE TRIGGER slm_mastery_update_requires_delayed_pass
BEFORE UPDATE OF state ON slm_vocabulary_progress
WHEN NEW.state='MASTERED' AND NOT EXISTS (
 SELECT 1 FROM slm_assessment_attempts a JOIN slm_assessment_word_results r ON r.attempt_id=a.id
 WHERE a.user_id=NEW.user_id AND a.level=NEW.level AND a.kind='delayed' AND a.status='submitted'
 AND r.word_id=NEW.word_id AND r.section='independent_writing' AND r.passed=1
 AND (SELECT COUNT(DISTINCT r2.section) FROM slm_assessment_word_results r2 WHERE r2.attempt_id=a.id AND r2.word_id=NEW.word_id AND r2.passed=1)=3
)
BEGIN SELECT RAISE(ABORT,'mastery_requires_delayed_assessment'); END;
