-- Add a privacy-safe catalog type extension for categories not accepted by the
-- original university_programs CHECK constraint. Existing program rows and IDs
-- remain untouched; an override is opt-in and FK-bound to the stable program ID.
CREATE TABLE IF NOT EXISTS university_program_catalog_types (
  program_id TEXT PRIMARY KEY REFERENCES university_programs(id) ON DELETE RESTRICT,
  catalog_type TEXT NOT NULL CHECK (catalog_type IN ('language','foundation','bachelor','master','phd','1+4')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS university_program_catalog_type_idx
  ON university_program_catalog_types(catalog_type, program_id);
