-- Public structural schema only. Restricted data migrations require authorized provisioning.
ALTER TABLE university_programs ADD COLUMN soy_type_code TEXT NOT NULL DEFAULT 'UN'
  CHECK (soy_type_code IN ('LP','FP','UG','PG','PHD','SC','UN'));

ALTER TABLE university_programs ADD COLUMN soy_city_code TEXT NOT NULL DEFAULT 'UNK';

ALTER TABLE university_programs ADD COLUMN soy_intake_month INTEGER NOT NULL DEFAULT 0 CHECK (soy_intake_month BETWEEN 0 AND 12);

ALTER TABLE university_programs ADD COLUMN soy_intake_year INTEGER NOT NULL DEFAULT 0 CHECK (soy_intake_year BETWEEN 0 AND 2200);

ALTER TABLE university_programs ADD COLUMN offer_status TEXT NOT NULL DEFAULT 'Available'
  CHECK (offer_status IN ('Draft','Available','Closed','Archived'));

CREATE TABLE university_program_code_sequence (
  type_code TEXT NOT NULL, city_code TEXT NOT NULL, intake_month INTEGER NOT NULL,
  intake_year INTEGER NOT NULL, next_number INTEGER NOT NULL CHECK (next_number > 1),
  PRIMARY KEY(type_code, city_code, intake_month, intake_year)
);

CREATE TABLE university_program_code_registry (
  internal_program_id TEXT PRIMARY KEY,
  university_id TEXT NOT NULL REFERENCES admin_universities(id) ON DELETE RESTRICT,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('structured','legacy')),
  soy_program_code TEXT UNIQUE,
  type_code TEXT NOT NULL, city_code TEXT NOT NULL,
  intake_month INTEGER NOT NULL, intake_year INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TRIGGER university_program_code_issue AFTER INSERT ON university_program_code_registry
WHEN NEW.soy_program_code IS NULL BEGIN
  INSERT INTO university_program_code_sequence(type_code,city_code,intake_month,intake_year,next_number)
    VALUES(NEW.type_code,NEW.city_code,NEW.intake_month,NEW.intake_year,2)
    ON CONFLICT(type_code,city_code,intake_month,intake_year)
    DO UPDATE SET next_number=next_number+1;
  UPDATE university_program_code_registry SET soy_program_code='SY-'||NEW.type_code||'-'||NEW.city_code||'-'||
    printf('%02d',NEW.intake_month)||'-'||printf('%02d',NEW.intake_year%100)||'-'||
    printf('%03d',(SELECT next_number-1 FROM university_program_code_sequence WHERE type_code=NEW.type_code AND city_code=NEW.city_code AND intake_month=NEW.intake_month AND intake_year=NEW.intake_year))
    WHERE internal_program_id=NEW.internal_program_id;
END;

CREATE TRIGGER university_program_code_immutable BEFORE UPDATE OF soy_program_code ON university_program_code_registry
WHEN OLD.soy_program_code IS NOT NULL AND NEW.soy_program_code <> OLD.soy_program_code
BEGIN SELECT RAISE(ABORT,'SOY programme codes are permanent'); END;

CREATE TRIGGER university_program_code_permanent BEFORE DELETE ON university_program_code_registry
BEGIN SELECT RAISE(ABORT,'SOY programme code registry rows are permanent'); END;

CREATE TRIGGER university_program_code_from_structured AFTER INSERT ON university_programs BEGIN
  INSERT OR IGNORE INTO university_program_code_registry(internal_program_id,university_id,source_kind,soy_program_code,type_code,city_code,intake_month,intake_year,created_at)
  VALUES(NEW.id,NEW.university_id,'structured',NULL,CASE WHEN NEW.soy_type_code='UN' THEN CASE lower(NEW.catalog_type) WHEN 'language' THEN 'LP' WHEN 'foundation' THEN 'FP' WHEN 'bachelor' THEN 'UG' WHEN 'master' THEN 'PG' WHEN 'phd' THEN 'PHD' ELSE 'UN' END ELSE NEW.soy_type_code END,NEW.soy_city_code,NEW.soy_intake_month,NEW.soy_intake_year,NEW.created_at);
END;

CREATE TRIGGER university_program_code_from_legacy_insert AFTER INSERT ON admin_universities BEGIN
  INSERT OR IGNORE INTO university_program_code_registry(internal_program_id,university_id,source_kind,soy_program_code,type_code,city_code,intake_month,intake_year,created_at)
  SELECT 'legacy:'||NEW.id||':'||j.key,NEW.id,'legacy',NULL,
    CASE lower(json_extract(j.value,'$.catalog_type')) WHEN 'language' THEN 'LP' WHEN 'foundation' THEN 'FP' WHEN 'bachelor' THEN 'UG' WHEN 'master' THEN 'PG' WHEN 'phd' THEN 'PHD' ELSE 'UN' END,
    COALESCE(NULLIF(json_extract(j.value,'$.soy_city_code'),''),'UNK'),0,0,NEW.created_at
  FROM json_each(NEW.payload_json,'$.programs') j WHERE j.type='object';
END;

CREATE TRIGGER university_program_code_from_legacy_update AFTER UPDATE OF payload_json ON admin_universities BEGIN
  INSERT OR IGNORE INTO university_program_code_registry(internal_program_id,university_id,source_kind,soy_program_code,type_code,city_code,intake_month,intake_year,created_at)
  SELECT 'legacy:'||NEW.id||':'||j.key,NEW.id,'legacy',NULL,
    CASE lower(json_extract(j.value,'$.catalog_type')) WHEN 'language' THEN 'LP' WHEN 'foundation' THEN 'FP' WHEN 'bachelor' THEN 'UG' WHEN 'master' THEN 'PG' WHEN 'phd' THEN 'PHD' ELSE 'UN' END,
    COALESCE(NULLIF(json_extract(j.value,'$.soy_city_code'),''),'UNK'),0,0,NEW.updated_at
  FROM json_each(NEW.payload_json,'$.programs') j WHERE j.type='object';
END;

CREATE TABLE university_program_expenses (
  id TEXT PRIMARY KEY, university_id TEXT NOT NULL REFERENCES admin_universities(id) ON DELETE RESTRICT,
  program_id TEXT, expense_type TEXT NOT NULL CHECK(expense_type IN ('registration','other','deposit','financial_guarantee')),
  cost_class TEXT NOT NULL CHECK(cost_class IN ('mandatory','optional','refundable_deposit','financial_guarantee')),
  presence_status TEXT NOT NULL CHECK(presence_status IN ('unknown','not_applicable','specified')),
  amount REAL, currency TEXT, fee_period TEXT, conditions_json TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK(verification_status IN ('unverified','verified')),
  source_reference TEXT, verified_at TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  FOREIGN KEY(program_id,university_id) REFERENCES university_programs(id,university_id) ON DELETE RESTRICT,
  CHECK((presence_status='specified' AND amount IS NOT NULL AND amount>=0 AND currency IS NOT NULL AND length(currency)=3 AND fee_period IS NOT NULL AND length(fee_period)>0) OR (presence_status IN ('unknown','not_applicable') AND amount IS NULL AND currency IS NULL AND fee_period IS NULL))
);

CREATE INDEX university_program_expenses_public_idx ON university_program_expenses(program_id,verification_status,expense_type);
