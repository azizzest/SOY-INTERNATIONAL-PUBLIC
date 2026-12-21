-- Versioned, digest-bound incremental recovery intake. These tables are private
-- staging only: they are never joined into public catalogue projections.
CREATE TABLE university_catalogue_recovery_v2_batches (
  batch_id TEXT PRIMARY KEY CHECK (length(batch_id) = 64),
  payload_sha256 TEXT NOT NULL CHECK (length(payload_sha256) = 64),
  source_candidate_sha256 TEXT NOT NULL CHECK (length(source_candidate_sha256) = 64),
  source_workbook_sha256 TEXT NOT NULL CHECK (length(source_workbook_sha256) = 64),
  source_mapping_sha256 TEXT NOT NULL CHECK (length(source_mapping_sha256) = 64),
  record_count INTEGER NOT NULL CHECK (record_count BETWEEN 1 AND 25),
  state TEXT NOT NULL DEFAULT 'staged_private' CHECK (state IN ('staged_private','published')),
  created_by TEXT NOT NULL REFERENCES admin_users(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE university_catalogue_recovery_v2_records (
  batch_id TEXT NOT NULL REFERENCES university_catalogue_recovery_v2_batches(batch_id) ON DELETE CASCADE,
  source_candidate_sha256 TEXT NOT NULL CHECK (length(source_candidate_sha256) = 64),
  program_id TEXT NOT NULL REFERENCES university_programs(id) ON DELETE RESTRICT,
  soy_program_code TEXT NOT NULL,
  expected_university_id TEXT NOT NULL REFERENCES admin_universities(id) ON DELETE RESTRICT,
  supplier_reported_json TEXT NOT NULL CHECK (json_valid(supplier_reported_json) AND json_type(supplier_reported_json) = 'object'),
  provenance_json TEXT NOT NULL CHECK (json_valid(provenance_json) AND json_type(provenance_json) = 'object'),
  review_snapshot_json TEXT NOT NULL CHECK (json_valid(review_snapshot_json) AND json_type(review_snapshot_json) = 'object'),
  state TEXT NOT NULL DEFAULT 'staged_private' CHECK (state IN ('staged_private','published')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(batch_id, program_id),
  UNIQUE(batch_id, soy_program_code),
  UNIQUE(source_candidate_sha256, program_id)
);
CREATE INDEX university_catalogue_recovery_v2_records_program_idx
  ON university_catalogue_recovery_v2_records(program_id, created_at);

-- Release decisions enter the publish path only as signed, batch-bound evidence.
-- The private signing key is never stored in D1; verification uses a Worker secret.
CREATE TABLE university_catalogue_recovery_v2_approvals (
  batch_id TEXT PRIMARY KEY REFERENCES university_catalogue_recovery_v2_batches(batch_id) ON DELETE RESTRICT,
  payload_sha256 TEXT NOT NULL CHECK (length(payload_sha256) = 64),
  approval_sha256 TEXT NOT NULL UNIQUE CHECK (length(approval_sha256) = 64),
  approval_json TEXT NOT NULL CHECK (json_valid(approval_json) AND json_type(approval_json) = 'object'),
  signature TEXT NOT NULL CHECK (length(signature) = 64),
  approved_by TEXT NOT NULL,
  approved_at INTEGER NOT NULL
);
CREATE TRIGGER university_catalogue_recovery_v2_approvals_no_update
BEFORE UPDATE ON university_catalogue_recovery_v2_approvals BEGIN SELECT RAISE(ABORT, 'recovery approval is immutable'); END;
CREATE TRIGGER university_catalogue_recovery_v2_approvals_no_delete
BEFORE DELETE ON university_catalogue_recovery_v2_approvals BEGIN SELECT RAISE(ABORT, 'recovery approval is immutable'); END;

-- Transaction-local sentinel rows force the whole D1 batch to roll back if a
-- guarded public row update or batch-state transition affects the wrong count.
CREATE TABLE university_catalogue_recovery_v2_publish_guard (
  batch_id TEXT NOT NULL,
  program_id TEXT NOT NULL,
  ok INTEGER NOT NULL CHECK (ok = 1),
  PRIMARY KEY(batch_id, program_id)
);
