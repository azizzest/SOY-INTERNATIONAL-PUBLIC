-- Add source-backed public catalogue names and original programme codes.
-- Existing rows remain unchanged and nullable fields keep legacy records private by default.
ALTER TABLE admin_universities ADD COLUMN name_en TEXT;
ALTER TABLE admin_universities ADD COLUMN name_zh TEXT;
ALTER TABLE admin_universities ADD COLUMN name_ru TEXT;
ALTER TABLE admin_universities ADD COLUMN name_tj TEXT;
ALTER TABLE admin_universities ADD COLUMN source_reference_json TEXT
  CHECK (source_reference_json IS NULL OR (json_valid(source_reference_json) AND json_type(source_reference_json) = 'object'));

ALTER TABLE university_programs ADD COLUMN source_program_code TEXT;
ALTER TABLE university_programs ADD COLUMN name_en TEXT;
ALTER TABLE university_programs ADD COLUMN name_zh TEXT;
ALTER TABLE university_programs ADD COLUMN name_ru TEXT;
ALTER TABLE university_programs ADD COLUMN name_tj TEXT;
ALTER TABLE university_programs ADD COLUMN source_reference_json TEXT
  CHECK (source_reference_json IS NULL OR (json_valid(source_reference_json) AND json_type(source_reference_json) = 'object'));

CREATE INDEX IF NOT EXISTS university_programs_source_code_idx
  ON university_programs(source_program_code) WHERE source_program_code IS NOT NULL;
