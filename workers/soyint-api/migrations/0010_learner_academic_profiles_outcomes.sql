-- UNI-E: private learner academic profiles and evidence-backed aggregate outcomes.
-- No existing learner, university, or application rows are changed.
CREATE TABLE IF NOT EXISTS learner_academic_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  profile_json TEXT NOT NULL CHECK(json_valid(profile_json) AND json_type(profile_json)='object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS university_admission_statistics (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL,
  program_ref TEXT NOT NULL DEFAULT '',
  intake_year INTEGER NOT NULL CHECK(intake_year BETWEEN 1900 AND 2200),
  applicant_count INTEGER NOT NULL CHECK(applicant_count >= 0),
  admitted_count INTEGER NOT NULL CHECK(admitted_count >= 0 AND admitted_count <= applicant_count),
  source_name TEXT NOT NULL,
  methodology TEXT NOT NULL,
  private_source_reference TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'pending_review' CHECK(verification_status IN ('pending_review','verified','rejected')),
  public_visible INTEGER NOT NULL DEFAULT 0 CHECK(public_visible IN (0,1)),
  submitted_by TEXT NOT NULL REFERENCES admin_users(id),
  verified_by TEXT REFERENCES admin_users(id),
  created_at INTEGER NOT NULL,
  verified_at TEXT,
  UNIQUE(public_id, program_ref, intake_year),
  CHECK(verification_status='verified' OR public_visible=0)
);
CREATE INDEX IF NOT EXISTS university_admission_stats_public_idx
  ON university_admission_statistics(public_id, program_ref, verification_status, public_visible, intake_year DESC);
