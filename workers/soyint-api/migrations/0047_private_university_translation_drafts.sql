-- Public structural schema only. Restricted data migrations require authorized provisioning.
CREATE TABLE university_private_translation_drafts (
  program_id TEXT NOT NULL REFERENCES university_programs(id) ON DELETE RESTRICT,
  batch_id TEXT NOT NULL,
  field_name TEXT NOT NULL CHECK(field_name='requirements_terms'),
  source_text_sha256 TEXT NOT NULL CHECK(length(source_text_sha256)=64),
  bundle_sha256 TEXT NOT NULL CHECK(length(bundle_sha256)=64),
  draft_json TEXT NOT NULL CHECK(json_valid(draft_json)),
  review_status TEXT NOT NULL CHECK(review_status='pending_native_review'),
  PRIMARY KEY(program_id,field_name,source_text_sha256)
);

CREATE TABLE university_private_translation_receipts (
  batch_id TEXT PRIMARY KEY,
  bundle_sha256 TEXT NOT NULL CHECK(length(bundle_sha256)=64),
  expected_count INTEGER NOT NULL CHECK(expected_count BETWEEN 1 AND 25),
  applied_count INTEGER NOT NULL CHECK(applied_count=expected_count)
);
