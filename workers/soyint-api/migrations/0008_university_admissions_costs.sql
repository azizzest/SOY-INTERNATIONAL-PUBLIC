-- Additive program admissions and cost data. Existing payloads and records remain unchanged.
PRAGMA foreign_keys = ON;

ALTER TABLE university_admission_requirements ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'unverified'
  CHECK (verification_status IN ('unverified','verified'));

ALTER TABLE university_scholarships ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'unverified'
  CHECK (verification_status IN ('unverified','verified'));
ALTER TABLE university_scholarships ADD COLUMN tuition_discount_type TEXT
  CHECK (tuition_discount_type IS NULL OR tuition_discount_type IN ('amount','percentage','full_waiver'));
ALTER TABLE university_scholarships ADD COLUMN tuition_discount_value REAL
  CHECK (tuition_discount_value IS NULL OR tuition_discount_value >= 0);
ALTER TABLE university_scholarships ADD COLUMN tuition_discount_currency TEXT;
ALTER TABLE university_scholarships ADD COLUMN tuition_discount_period TEXT;
ALTER TABLE university_scholarships ADD COLUMN discount_conditions_verified INTEGER NOT NULL DEFAULT 0
  CHECK (discount_conditions_verified IN (0,1));
ALTER TABLE university_scholarships ADD COLUMN eligibility_conditions_json TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(eligibility_conditions_json) AND json_type(eligibility_conditions_json) = 'array');
CREATE INDEX IF NOT EXISTS university_scholarships_program_verified_idx ON university_scholarships(program_id, verification_status, availability_status);

CREATE TABLE IF NOT EXISTS university_program_fees (
  id TEXT PRIMARY KEY,
  university_id TEXT NOT NULL,
  program_id TEXT,
  fee_type TEXT NOT NULL CHECK (fee_type IN ('tuition','accommodation','insurance','application')),
  presence_status TEXT NOT NULL CHECK (presence_status IN ('unknown','not_applicable','specified')),
  amount REAL,
  currency TEXT,
  fee_period TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','verified')),
  conditions_json TEXT CHECK (conditions_json IS NULL OR (json_valid(conditions_json) AND json_type(conditions_json) = 'object')),
  source_reference TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (program_id, university_id) REFERENCES university_programs(id, university_id) ON DELETE RESTRICT,
  FOREIGN KEY (university_id) REFERENCES admin_universities(id) ON DELETE RESTRICT,
  CHECK (
    (presence_status = 'specified' AND amount IS NOT NULL AND amount >= 0 AND currency IS NOT NULL AND length(currency)=3 AND fee_period IS NOT NULL AND length(fee_period)>0) OR
    (presence_status IN ('unknown','not_applicable') AND amount IS NULL AND currency IS NULL AND fee_period IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS university_program_fees_program_idx ON university_program_fees(university_id, program_id, fee_type, verification_status);
CREATE INDEX IF NOT EXISTS university_program_fees_public_lookup_idx ON university_program_fees(program_id, verification_status, fee_type);

CREATE TABLE IF NOT EXISTS university_program_intakes (
  id TEXT PRIMARY KEY,
  university_id TEXT NOT NULL,
  program_id TEXT NOT NULL,
  intake_label TEXT NOT NULL DEFAULT '',
  intake_start TEXT,
  application_deadline TEXT,
  availability_status TEXT NOT NULL CHECK (availability_status IN ('open','closed','upcoming','unconfirmed')),
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','verified')),
  source_reference TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (program_id, university_id) REFERENCES university_programs(id, university_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS university_program_intakes_program_idx ON university_program_intakes(university_id, program_id, availability_status, application_deadline);
CREATE INDEX IF NOT EXISTS university_program_intakes_public_lookup_idx ON university_program_intakes(program_id, verification_status, availability_status, intake_start);

CREATE TABLE IF NOT EXISTS university_quality_indicators (
  id TEXT PRIMARY KEY,
  university_id TEXT NOT NULL REFERENCES admin_universities(id) ON DELETE RESTRICT,
  program_id TEXT,
  indicator_code TEXT NOT NULL,
  value_json TEXT NOT NULL CHECK (json_valid(value_json) AND json_type(value_json) = 'object'),
  source_name TEXT NOT NULL,
  source_url TEXT,
  methodology TEXT NOT NULL,
  indicator_year INTEGER NOT NULL CHECK (indicator_year BETWEEN 1900 AND 2200),
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','verified')),
  source_reference TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (program_id, university_id) REFERENCES university_programs(id, university_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS university_quality_indicators_public_idx ON university_quality_indicators(university_id, program_id, verification_status, indicator_year DESC);
CREATE INDEX IF NOT EXISTS university_quality_indicators_program_lookup_idx ON university_quality_indicators(program_id, verification_status, indicator_year DESC);

CREATE TABLE IF NOT EXISTS university_rankings (
  id TEXT PRIMARY KEY,
  university_id TEXT NOT NULL REFERENCES admin_universities(id) ON DELETE RESTRICT,
  program_id TEXT,
  ranking_source TEXT NOT NULL,
  rank_value INTEGER NOT NULL CHECK (rank_value > 0),
  ranking_scope TEXT NOT NULL,
  methodology TEXT NOT NULL,
  ranking_year INTEGER NOT NULL CHECK (ranking_year BETWEEN 1900 AND 2200),
  source_url TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','verified')),
  source_reference TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (program_id, university_id) REFERENCES university_programs(id, university_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS university_rankings_public_idx ON university_rankings(university_id, program_id, verification_status, ranking_year DESC);
CREATE INDEX IF NOT EXISTS university_rankings_program_lookup_idx ON university_rankings(program_id, verification_status, ranking_year DESC);
