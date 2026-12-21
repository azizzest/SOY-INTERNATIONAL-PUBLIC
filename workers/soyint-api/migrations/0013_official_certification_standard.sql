-- Founder-approved SOY-INT certification policy v1.0 (2026-11-27).
-- Existing certificate and learner records are preserved; this is additive.
CREATE TABLE IF NOT EXISTS course_certification_policies (
  level INTEGER PRIMARY KEY CHECK(level BETWEEN 1 AND 4),
  lesson_completion_percent INTEGER NOT NULL CHECK(lesson_completion_percent BETWEEN 0 AND 100),
  vocabulary_mastery_percent INTEGER NOT NULL CHECK(vocabulary_mastery_percent BETWEEN 0 AND 100),
  writing_mastery_percent INTEGER NOT NULL CHECK(writing_mastery_percent BETWEEN 0 AND 100),
  final_exam_percent INTEGER NOT NULL CHECK(final_exam_percent BETWEEN 0 AND 100),
  policy_version TEXT NOT NULL,
  approval_source TEXT NOT NULL,
  approved_by_admin_id TEXT REFERENCES admin_users(id),
  approved_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS course_certification_policy_history (
  id TEXT PRIMARY KEY,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  policy_version TEXT NOT NULL,
  policy_json TEXT NOT NULL CHECK(json_valid(policy_json) AND json_type(policy_json)='object'),
  event TEXT NOT NULL CHECK(event IN ('founder_approved','founder_updated')),
  approval_source TEXT NOT NULL,
  actor_admin_id TEXT REFERENCES admin_users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS course_certification_policy_history_level_idx
  ON course_certification_policy_history(level,created_at DESC);

-- Evidence tables are intentionally empty until approved lesson mappings and
-- server-verifiable mastery workflows are available. Client-synced progress is
-- not certification evidence.
CREATE TABLE IF NOT EXISTS course_lesson_catalog (
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  lesson_id TEXT NOT NULL,
  approved INTEGER NOT NULL DEFAULT 0 CHECK(approved IN (0,1)),
  approved_at INTEGER,
  PRIMARY KEY(level,lesson_id),
  CHECK((approved=0 AND approved_at IS NULL) OR (approved=1 AND approved_at IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS course_lesson_completions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL,
  lesson_id TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,level,lesson_id),
  FOREIGN KEY(level,lesson_id) REFERENCES course_lesson_catalog(level,lesson_id)
);
CREATE TABLE IF NOT EXISTS course_vocabulary_mastery (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  word_id TEXT NOT NULL,
  mastered_at INTEGER NOT NULL,
  evidence_id TEXT NOT NULL,
  PRIMARY KEY(user_id,level,word_id)
);
CREATE TABLE IF NOT EXISTS course_writing_mastery (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  hanzi TEXT NOT NULL,
  mastered_at INTEGER NOT NULL,
  evidence_id TEXT NOT NULL,
  PRIMARY KEY(user_id,level,hanzi)
);

ALTER TABLE course_completions ADD COLUMN policy_version TEXT NOT NULL DEFAULT 'legacy-unversioned';
ALTER TABLE course_completions ADD COLUMN requirements_json TEXT NOT NULL DEFAULT '{}'
  CHECK(json_valid(requirements_json) AND json_type(requirements_json)='object');

INSERT INTO course_certification_policies
  (level,lesson_completion_percent,vocabulary_mastery_percent,writing_mastery_percent,final_exam_percent,policy_version,approval_source,approved_at)
VALUES
  (1,100,90,80,85,'1.0','SOY-INT Official Certification Standard — Founder approved 2026-11-27',1795737600),
  (2,100,90,80,85,'1.0','SOY-INT Official Certification Standard — Founder approved 2026-11-27',1795737600),
  (3,100,90,80,85,'1.0','SOY-INT Official Certification Standard — Founder approved 2026-11-27',1795737600),
  (4,100,90,80,85,'1.0','SOY-INT Official Certification Standard — Founder approved 2026-11-27',1795737600);

INSERT INTO course_certification_policy_history
  (id,level,policy_version,policy_json,event,approval_source,created_at)
SELECT 'founder-approved-v1.0-hsk-'||level,level,policy_version,
  json_object('lesson_completion_percent',lesson_completion_percent,'vocabulary_mastery_percent',vocabulary_mastery_percent,'writing_mastery_percent',writing_mastery_percent,'final_exam_percent',final_exam_percent),
  'founder_approved',approval_source,approved_at
FROM course_certification_policies;
