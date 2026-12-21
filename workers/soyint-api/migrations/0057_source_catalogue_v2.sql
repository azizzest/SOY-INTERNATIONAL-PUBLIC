-- Independent source-backed catalogue. No foreign keys to legacy records.
CREATE TABLE source_catalogue_v2_institutions (
  id TEXT PRIMARY KEY,
  profile_json TEXT NOT NULL CHECK(json_valid(profile_json)),
  revision INTEGER NOT NULL CHECK(revision > 0)
);
CREATE TABLE source_catalogue_v2_programmes (
  id TEXT PRIMARY KEY,
  institution_id TEXT NOT NULL REFERENCES source_catalogue_v2_institutions(id),
  record_json TEXT NOT NULL CHECK(json_valid(record_json)),
  revision INTEGER NOT NULL CHECK(revision > 0),
  published INTEGER NOT NULL DEFAULT 0 CHECK(published IN (0,1))
);
CREATE INDEX source_catalogue_v2_published ON source_catalogue_v2_programmes(published,institution_id);
CREATE TABLE source_catalogue_v2_batches (
  id TEXT PRIMARY KEY,
  payload_sha256 TEXT NOT NULL,
  imported_by TEXT NOT NULL,
  imported_at TEXT NOT NULL
);
-- Existing identifiers cannot be rebound by an incremental import.
CREATE TRIGGER source_catalogue_v2_no_rebind BEFORE UPDATE OF institution_id ON source_catalogue_v2_programmes
WHEN OLD.institution_id<>NEW.institution_id BEGIN SELECT RAISE(ABORT,'programme_identity_conflict'); END;
CREATE TRIGGER source_catalogue_v2_programme_insert_guard BEFORE INSERT ON source_catalogue_v2_programmes
WHEN EXISTS(SELECT 1 FROM source_catalogue_v2_programmes WHERE id=NEW.id AND institution_id<>NEW.institution_id)
BEGIN SELECT RAISE(ABORT,'programme_identity_conflict'); END;
CREATE TRIGGER source_catalogue_v2_programme_revision_guard BEFORE INSERT ON source_catalogue_v2_programmes
WHEN EXISTS(SELECT 1 FROM source_catalogue_v2_programmes WHERE id=NEW.id
  AND (revision>NEW.revision OR (revision=NEW.revision AND record_json<>NEW.record_json)))
BEGIN SELECT RAISE(ABORT,'programme_revision_conflict'); END;
CREATE TRIGGER source_catalogue_v2_institution_revision_guard BEFORE INSERT ON source_catalogue_v2_institutions
WHEN EXISTS(SELECT 1 FROM source_catalogue_v2_institutions WHERE id=NEW.id
  AND (revision>NEW.revision OR (revision=NEW.revision AND profile_json<>NEW.profile_json)))
BEGIN SELECT RAISE(ABORT,'institution_revision_conflict'); END;
