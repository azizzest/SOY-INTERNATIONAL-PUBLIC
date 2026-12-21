-- Cleared image references are attached to internal programme IDs. Public APIs
-- project them only when both the programme and photo are Founder-published.
CREATE TABLE IF NOT EXISTS university_program_photos (
  id TEXT PRIMARY KEY,
  university_id TEXT NOT NULL REFERENCES admin_universities(id) ON DELETE RESTRICT,
  program_id TEXT NOT NULL REFERENCES university_programs(id) ON DELETE RESTRICT,
  asset_path TEXT NOT NULL CHECK(asset_path GLOB 'assets/university-photos/*'),
  image_kind TEXT NOT NULL CHECK(image_kind IN ('campus','city')),
  rights_status TEXT NOT NULL DEFAULT 'unverified' CHECK(rights_status IN ('unverified','founder_confirmed')),
  publication_status TEXT NOT NULL DEFAULT 'Draft' CHECK(publication_status IN ('Draft','Published','Archived')),
  source_reference_json TEXT CHECK(source_reference_json IS NULL OR json_valid(source_reference_json)),
  created_by TEXT NOT NULL REFERENCES admin_users(id) ON DELETE RESTRICT,
  approved_by TEXT REFERENCES admin_users(id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(program_id)
);
CREATE INDEX IF NOT EXISTS university_program_photos_public_idx
  ON university_program_photos(program_id,publication_status,rights_status);
