-- Additive UNI-D support. Existing catalog rows are not rewritten.
ALTER TABLE university_admission_requirements ADD COLUMN verified_at TEXT;
ALTER TABLE university_scholarships ADD COLUMN verified_at TEXT;
ALTER TABLE university_program_fees ADD COLUMN verified_at TEXT;
ALTER TABLE university_program_intakes ADD COLUMN verified_at TEXT;
ALTER TABLE university_program_intakes ADD COLUMN deadline_timezone TEXT;
ALTER TABLE university_quality_indicators ADD COLUMN verified_at TEXT;
ALTER TABLE university_rankings ADD COLUMN verified_at TEXT;

CREATE INDEX IF NOT EXISTS university_fees_verified_sort_idx
  ON university_program_fees(verification_status, fee_type, currency, fee_period, amount, program_id);
CREATE INDEX IF NOT EXISTS university_intakes_verified_sort_idx
  ON university_program_intakes(verification_status, availability_status, program_id, intake_start);
CREATE INDEX IF NOT EXISTS university_quality_verified_sort_idx
  ON university_quality_indicators(verification_status, indicator_code, indicator_year, program_id);

CREATE TABLE IF NOT EXISTS university_favorites (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_id TEXT NOT NULL,
  program_ref TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, public_id, program_ref)
);
CREATE INDEX IF NOT EXISTS university_favorites_user_idx
  ON university_favorites(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS university_applications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_id TEXT NOT NULL,
  program_ref TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'submitted'
    CHECK(status IN ('submitted','in_review','contacted','withdrawn')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(user_id, public_id, program_ref)
);
CREATE INDEX IF NOT EXISTS university_applications_user_idx
  ON university_applications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS university_applications_admin_idx
  ON university_applications(status, created_at DESC);
