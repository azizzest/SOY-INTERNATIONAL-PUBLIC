-- Additive normalized university catalog foundation.
-- Existing admin_universities rows and their payload_json are left untouched.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS university_academic_fields (
  id TEXT PRIMARY KEY,
  field_code TEXT NOT NULL UNIQUE,
  labels_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(labels_json) AND json_type(labels_json) = 'object'),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS university_programs (
  id TEXT PRIMARY KEY,
  university_id TEXT NOT NULL REFERENCES admin_universities(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  program_type TEXT NOT NULL,
  degree_level TEXT NOT NULL,
  duration_json TEXT CHECK (duration_json IS NULL OR (json_valid(duration_json) AND json_type(duration_json) = 'object')),
  instruction_languages_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(instruction_languages_json) AND json_type(instruction_languages_json) = 'array'),
  intake_json TEXT CHECK (intake_json IS NULL OR (json_valid(intake_json) AND json_type(intake_json) = 'array')),
  status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Review','Published','Archived')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  published_at INTEGER,
  UNIQUE (id, university_id)
);
CREATE INDEX IF NOT EXISTS university_programs_university_idx ON university_programs(university_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS university_program_majors (
  id TEXT PRIMARY KEY,
  program_id TEXT NOT NULL REFERENCES university_programs(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (program_id, name)
);
CREATE INDEX IF NOT EXISTS university_program_majors_program_idx ON university_program_majors(program_id, name);

CREATE TABLE IF NOT EXISTS university_major_academic_fields (
  major_id TEXT NOT NULL REFERENCES university_program_majors(id) ON DELETE RESTRICT,
  field_id TEXT NOT NULL REFERENCES university_academic_fields(id) ON DELETE RESTRICT,
  PRIMARY KEY (major_id, field_id)
);

CREATE TABLE IF NOT EXISTS university_admission_requirements (
  id TEXT PRIMARY KEY,
  program_id TEXT NOT NULL,
  university_id TEXT NOT NULL,
  requirement_type TEXT NOT NULL,
  presence_status TEXT NOT NULL CHECK (presence_status IN ('unknown','not_required','specified')),
  details_json TEXT,
  source_reference TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (program_id, university_id) REFERENCES university_programs(id, university_id) ON DELETE RESTRICT,
  CHECK (
    (presence_status = 'specified' AND details_json IS NOT NULL AND json_valid(details_json)) OR
    (presence_status IN ('unknown','not_required') AND details_json IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS university_admission_requirements_program_idx ON university_admission_requirements(program_id, requirement_type, presence_status);

CREATE TABLE IF NOT EXISTS university_scholarships (
  id TEXT PRIMARY KEY,
  university_id TEXT NOT NULL REFERENCES admin_universities(id) ON DELETE RESTRICT,
  program_id TEXT,
  scholarship_type TEXT NOT NULL,
  name TEXT NOT NULL,
  availability_status TEXT NOT NULL DEFAULT 'unknown' CHECK (availability_status IN ('unknown','available','not_available')),
  details_json TEXT CHECK (details_json IS NULL OR (json_valid(details_json) AND json_type(details_json) = 'object')),
  source_reference TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (program_id, university_id) REFERENCES university_programs(id, university_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS university_scholarships_university_idx ON university_scholarships(university_id, program_id, availability_status);
