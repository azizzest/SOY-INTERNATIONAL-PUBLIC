-- Store supplier-reported catalogue facts on the existing stable program rows.
-- These facts remain explicitly unverified and do not alter IDs, codes or FKs.
ALTER TABLE university_programs ADD COLUMN supplier_reported_json TEXT
  CHECK (supplier_reported_json IS NULL OR (json_valid(supplier_reported_json) AND json_type(supplier_reported_json) = 'object'));

CREATE TABLE university_catalogue_recovery_batches (
  candidate_sha256 TEXT PRIMARY KEY CHECK (length(candidate_sha256) = 64),
  expected_records INTEGER NOT NULL CHECK (expected_records BETWEEN 1 AND 190),
  applied_records INTEGER NOT NULL CHECK (applied_records BETWEEN 0 AND 190),
  created_by TEXT NOT NULL REFERENCES admin_users(id),
  created_at INTEGER NOT NULL
);

-- Detailed source locators remain private and are never joined into public DTOs.
CREATE TABLE university_program_source_provenance (
  program_id TEXT PRIMARY KEY REFERENCES university_programs(id) ON DELETE CASCADE,
  candidate_sha256 TEXT NOT NULL CHECK (length(candidate_sha256) = 64),
  provenance_json TEXT NOT NULL CHECK (json_valid(provenance_json) AND json_type(provenance_json) = 'object'),
  updated_at INTEGER NOT NULL
);

-- A reversible app rollback first copies the supplier projection and private
-- provenance here, then removes the live column/table. The stable program and
-- application identifiers are retained for exact restoration.
CREATE TABLE university_catalogue_recovery_archive (
  candidate_sha256 TEXT NOT NULL CHECK (length(candidate_sha256) = 64),
  program_id TEXT NOT NULL,
  university_id TEXT NOT NULL,
  soy_program_code TEXT NOT NULL,
  supplier_reported_json TEXT NOT NULL CHECK (json_valid(supplier_reported_json) AND json_type(supplier_reported_json) = 'object'),
  provenance_json TEXT NOT NULL CHECK (json_valid(provenance_json) AND json_type(provenance_json) = 'object'),
  archived_at INTEGER NOT NULL,
  PRIMARY KEY(candidate_sha256, program_id)
);
