-- Server-graded course evidence. Additive: historical/local progress remains
-- untouched and is not promoted to verified evidence.
ALTER TABLE course_lesson_completions ADD COLUMN evidence_id TEXT;
ALTER TABLE course_vocabulary_mastery ADD COLUMN evidence_attempt_id TEXT;
ALTER TABLE course_writing_mastery ADD COLUMN evidence_attempt_id TEXT;

CREATE TABLE IF NOT EXISTS course_lesson_word_mappings (
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  lesson_id TEXT NOT NULL,
  word_id TEXT NOT NULL REFERENCES curriculum_words(word_id),
  source_record_id TEXT NOT NULL,
  review_status TEXT NOT NULL CHECK(review_status IN ('pending_review','approved','rejected')),
  reviewed_by TEXT REFERENCES admin_users(id),
  reviewed_at INTEGER,
  PRIMARY KEY(level,lesson_id,word_id),
  FOREIGN KEY(level,lesson_id) REFERENCES course_lesson_catalog(level,lesson_id),
  CHECK((review_status='approved' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
     OR review_status!='approved')
);
CREATE INDEX IF NOT EXISTS course_lesson_word_mappings_approved_idx
  ON course_lesson_word_mappings(level,lesson_id,review_status,word_id);

CREATE TABLE IF NOT EXISTS course_evidence_rule_policies (
  level INTEGER PRIMARY KEY CHECK(level BETWEEN 1 AND 4),
  rule_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending_founder_approval','founder_approved')),
  rules_json TEXT NOT NULL CHECK(json_valid(rules_json) AND json_type(rules_json)='object'),
  approved_by_admin_id TEXT REFERENCES admin_users(id),
  approved_at INTEGER
);
CREATE TABLE IF NOT EXISTS course_evidence_rule_history (
  id TEXT PRIMARY KEY,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  rule_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending_founder_approval','founder_approved')),
  rules_json TEXT NOT NULL CHECK(json_valid(rules_json) AND json_type(rules_json)='object'),
  actor_admin_id TEXT REFERENCES admin_users(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS course_lesson_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  lesson_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('in_progress','submitted','expired')),
  questions_json TEXT NOT NULL CHECK(json_valid(questions_json)),
  result_json TEXT CHECK(result_json IS NULL OR (json_valid(result_json) AND json_type(result_json)='object')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  submitted_at INTEGER,
  FOREIGN KEY(level,lesson_id) REFERENCES course_lesson_catalog(level,lesson_id)
);
CREATE INDEX IF NOT EXISTS course_lesson_attempts_user_idx
  ON course_lesson_attempts(user_id,level,lesson_id,status,expires_at);

CREATE TABLE IF NOT EXISTS course_vocabulary_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  rule_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('in_progress','submitted','expired')),
  questions_json TEXT NOT NULL CHECK(json_valid(questions_json)),
  result_json TEXT CHECK(result_json IS NULL OR (json_valid(result_json) AND json_type(result_json)='object')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  submitted_at INTEGER
);
CREATE INDEX IF NOT EXISTS course_vocabulary_attempts_user_idx
  ON course_vocabulary_attempts(user_id,level,status,expires_at);

CREATE TABLE IF NOT EXISTS course_writing_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  hanzi TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('in_progress','submitted','expired')),
  result_json TEXT CHECK(result_json IS NULL OR (json_valid(result_json) AND json_type(result_json)='object')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  submitted_at INTEGER
);
CREATE INDEX IF NOT EXISTS course_writing_attempts_user_idx
  ON course_writing_attempts(user_id,level,hanzi,status,expires_at);

CREATE INDEX IF NOT EXISTS course_vocabulary_mastery_verified_idx
  ON course_vocabulary_mastery(user_id,level,evidence_attempt_id,word_id);
CREATE INDEX IF NOT EXISTS course_writing_mastery_verified_idx
  ON course_writing_mastery(user_id,level,evidence_attempt_id,hanzi);

-- The following rules are proposals, not educational approvals. The API may
-- record evidence under this version, but certificate readiness stays closed
-- until a Founder approves each level's evidence semantics.
INSERT INTO course_evidence_rule_policies(level,rule_version,status,rules_json)
VALUES
 (1,'evidence-v1.0','pending_founder_approval',json_object('lesson','A lesson counts only when approved and every mapped approved word is answered correctly in one server-created attempt. Every mapping requires reviewed source_record_id, reviewer, and review time.','vocabulary','Denominator is distinct approved word_id records. A word counts once after one correct server-graded randomized translation question; wrong answers do not erase prior mastery.','writing','Denominator is distinct Han characters in approved vocabulary. A character counts once after every canonical stroke is accepted in a server-created attempt.','writing_stroke_count','must equal canonical reference stroke count','writing_trace_points_min',2,'writing_trace_points_max',256,'writing_canvas_coordinate_min',0,'writing_canvas_coordinate_max',320,'writing_path_length_ratio_min',0.4,'writing_path_length_ratio_max',2.5,'writing_endpoint_distance_max',180,'writing_symmetric_mean_polyline_distance_max',150,'legacy_progress','never qualifies; only attempts created and graded by this Worker count')),
 (2,'evidence-v1.0','pending_founder_approval',json_object('lesson','A lesson counts only when approved and every mapped approved word is answered correctly in one server-created attempt. Every mapping requires reviewed source_record_id, reviewer, and review time.','vocabulary','Denominator is distinct approved word_id records. A word counts once after one correct server-graded randomized translation question; wrong answers do not erase prior mastery.','writing','Denominator is distinct Han characters in approved vocabulary. A character counts once after every canonical stroke is accepted in a server-created attempt.','writing_stroke_count','must equal canonical reference stroke count','writing_trace_points_min',2,'writing_trace_points_max',256,'writing_canvas_coordinate_min',0,'writing_canvas_coordinate_max',320,'writing_path_length_ratio_min',0.4,'writing_path_length_ratio_max',2.5,'writing_endpoint_distance_max',180,'writing_symmetric_mean_polyline_distance_max',150,'legacy_progress','never qualifies; only attempts created and graded by this Worker count')),
 (3,'evidence-v1.0','pending_founder_approval',json_object('lesson','A lesson counts only when approved and every mapped approved word is answered correctly in one server-created attempt. Every mapping requires reviewed source_record_id, reviewer, and review time.','vocabulary','Denominator is distinct approved word_id records. A word counts once after one correct server-graded randomized translation question; wrong answers do not erase prior mastery.','writing','Denominator is distinct Han characters in approved vocabulary. A character counts once after every canonical stroke is accepted in a server-created attempt.','writing_stroke_count','must equal canonical reference stroke count','writing_trace_points_min',2,'writing_trace_points_max',256,'writing_canvas_coordinate_min',0,'writing_canvas_coordinate_max',320,'writing_path_length_ratio_min',0.4,'writing_path_length_ratio_max',2.5,'writing_endpoint_distance_max',180,'writing_symmetric_mean_polyline_distance_max',150,'legacy_progress','never qualifies; only attempts created and graded by this Worker count')),
 (4,'evidence-v1.0','pending_founder_approval',json_object('lesson','A lesson counts only when approved and every mapped approved word is answered correctly in one server-created attempt. Every mapping requires reviewed source_record_id, reviewer, and review time.','vocabulary','Denominator is distinct approved word_id records. A word counts once after one correct server-graded randomized translation question; wrong answers do not erase prior mastery.','writing','Denominator is distinct Han characters in approved vocabulary. A character counts once after every canonical stroke is accepted in a server-created attempt.','writing_stroke_count','must equal canonical reference stroke count','writing_trace_points_min',2,'writing_trace_points_max',256,'writing_canvas_coordinate_min',0,'writing_canvas_coordinate_max',320,'writing_path_length_ratio_min',0.4,'writing_path_length_ratio_max',2.5,'writing_endpoint_distance_max',180,'writing_symmetric_mean_polyline_distance_max',150,'legacy_progress','never qualifies; only attempts created and graded by this Worker count'));
INSERT INTO course_evidence_rule_history(id,level,rule_version,status,rules_json,created_at)
SELECT 'evidence-proposal-v1.0-hsk-'||level,level,rule_version,status,rules_json,1795737600
FROM course_evidence_rule_policies;
