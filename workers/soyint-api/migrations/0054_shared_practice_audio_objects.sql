-- Permit multiple explicit canonical practice mappings to the same immutable audio object.
-- Existing rows and all release/immutability guards are preserved.
CREATE TABLE slm_audio_assets_next (
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  word_id TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  content_sha256 TEXT NOT NULL CHECK(length(content_sha256)=64),
  byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND 2000000),
  media_type TEXT NOT NULL CHECK(media_type IN ('audio/mpeg','audio/mp4','audio/ogg','audio/wav','audio/webm')),
  language TEXT NOT NULL DEFAULT 'zh' CHECK(language IN ('zh','cmn')),
  pronunciation_type TEXT NOT NULL CHECK(pronunciation_type IN ('lexical','contextual')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','verified','published','archived')),
  verified_at INTEGER,
  created_at INTEGER NOT NULL,
  acceptance_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(acceptance_json)),
  release_scope TEXT NOT NULL DEFAULT 'graded' CHECK(release_scope IN ('graded','non_graded_practice')),
  pronunciation_verified INTEGER NOT NULL DEFAULT 0 CHECK(pronunciation_verified IN (0,1)),
  PRIMARY KEY(level,word_id),
  FOREIGN KEY(level,word_id) REFERENCES slm_curriculum_memberships(level,word_id) ON DELETE RESTRICT
);
INSERT INTO slm_audio_assets_next SELECT level,word_id,storage_key,content_sha256,byte_length,media_type,language,pronunciation_type,status,verified_at,created_at,acceptance_json,release_scope,pronunciation_verified FROM slm_audio_assets;
DROP TABLE slm_audio_assets;
ALTER TABLE slm_audio_assets_next RENAME TO slm_audio_assets;
CREATE INDEX slm_audio_assets_storage_idx ON slm_audio_assets(storage_key);
CREATE TRIGGER slm_audio_assets_shared_object_guard
BEFORE INSERT ON slm_audio_assets
WHEN EXISTS (
  SELECT 1 FROM slm_audio_assets a WHERE a.storage_key=NEW.storage_key AND
  (a.release_scope!='non_graded_practice' OR NEW.release_scope!='non_graded_practice'
   OR a.content_sha256!=NEW.content_sha256 OR a.byte_length!=NEW.byte_length
   OR a.media_type!=NEW.media_type OR a.language!=NEW.language
   OR a.pronunciation_type!=NEW.pronunciation_type)
)
BEGIN
  SELECT RAISE(ABORT,'slm_audio_shared_object_conflict');
END;

CREATE TRIGGER slm_audio_assets_mapping_immutable
BEFORE UPDATE OF level, word_id, storage_key, content_sha256, byte_length, media_type, language, pronunciation_type
ON slm_audio_assets
WHEN NEW.level IS NOT OLD.level OR NEW.word_id IS NOT OLD.word_id OR NEW.storage_key IS NOT OLD.storage_key
  OR NEW.content_sha256 IS NOT OLD.content_sha256 OR NEW.byte_length IS NOT OLD.byte_length
  OR NEW.media_type IS NOT OLD.media_type OR NEW.language IS NOT OLD.language
  OR NEW.pronunciation_type IS NOT OLD.pronunciation_type
BEGIN
  SELECT RAISE(ABORT, 'slm_audio_asset_mapping_immutable');
END;

CREATE TRIGGER slm_audio_assets_delete_forbidden
BEFORE DELETE ON slm_audio_assets
BEGIN
  SELECT RAISE(ABORT, 'slm_audio_asset_mapping_immutable');
END;

CREATE TRIGGER slm_audio_assets_publish_requires_acceptance_insert
BEFORE INSERT ON slm_audio_assets
WHEN NEW.status='published' AND (
  (NEW.release_scope='non_graded_practice' AND (
    NEW.pronunciation_verified != 0
    OR json_extract(NEW.acceptance_json,'$.schema_version') IS NOT 3
    OR json_extract(NEW.acceptance_json,'$.release_scope') IS NOT 'non_graded_practice'
    OR json_extract(NEW.acceptance_json,'$.pronunciation_verified') IS NOT 0
    OR json_extract(NEW.acceptance_json,'$.graded_eligible') IS NOT 0
    OR json_extract(NEW.acceptance_json,'$.sha256') IS NOT NEW.content_sha256
    OR json_extract(NEW.acceptance_json,'$.level') IS NOT NEW.level
    OR json_extract(NEW.acceptance_json,'$.word_id') IS NOT NEW.word_id
    OR length(COALESCE(json_extract(NEW.acceptance_json,'$.batch_sha256'),'')) != 64
    OR json_extract(NEW.acceptance_json,'$.batch_sha256') GLOB '*[^0-9a-f]*'
    OR length(COALESCE(json_extract(NEW.acceptance_json,'$.r2_upload_receipt_sha256'),'')) != 64
    OR json_extract(NEW.acceptance_json,'$.r2_upload_receipt_sha256') GLOB '*[^0-9a-f]*'
    OR length(COALESCE(json_extract(NEW.acceptance_json,'$.founder_attestation_sha256'),'')) != 64
    OR json_extract(NEW.acceptance_json,'$.founder_attestation_sha256') GLOB '*[^0-9a-f]*'
    OR length(COALESCE(json_extract(NEW.acceptance_json,'$.corpus_manifest_sha256'),'')) != 64
    OR json_extract(NEW.acceptance_json,'$.corpus_manifest_sha256') GLOB '*[^0-9a-f]*'
    OR length(COALESCE(json_extract(NEW.acceptance_json,'$.canonical_mappings_sha256'),'')) != 64
    OR json_extract(NEW.acceptance_json,'$.canonical_mappings_sha256') GLOB '*[^0-9a-f]*'
    OR json_extract(NEW.acceptance_json,'$.technical_qa') IS NOT 'PASS_AFINFO_MP3_24000HZ_MONO'
  ))
  OR (NEW.release_scope='graded' AND (
    NEW.pronunciation_verified != 1
    OR json_extract(NEW.acceptance_json,'$.schema_version') IS NOT 2
    OR json_extract(NEW.acceptance_json,'$.level') IS NOT NEW.level
    OR json_extract(NEW.acceptance_json,'$.word_id') IS NOT NEW.word_id
    OR json_extract(NEW.acceptance_json,'$.sha256') IS NOT NEW.content_sha256
    OR json_extract(NEW.acceptance_json,'$.mapping.status') IS NOT 'accepted'
    OR json_extract(NEW.acceptance_json,'$.pronunciation.status') IS NOT 'accepted'
    OR json_extract(NEW.acceptance_json,'$.acoustics.status') IS NOT 'accepted'
    OR json_extract(NEW.acceptance_json,'$.rights.status') IS NOT 'approved'
    OR json_extract(NEW.acceptance_json,'$.source_license.status') IS NOT 'approved'
    OR json_extract(NEW.acceptance_json,'$.voice_consent.status') IS NOT 'approved'
    OR json_extract(NEW.acceptance_json,'$.mapping.review_schema_version') IS NOT 2
    OR json_extract(NEW.acceptance_json,'$.pronunciation.review_schema_version') IS NOT 2
    OR json_extract(NEW.acceptance_json,'$.acoustics.review_schema_version') IS NOT 2
    OR json_extract(NEW.acceptance_json,'$.rights.review_schema_version') IS NOT 2
    OR json_extract(NEW.acceptance_json,'$.source_license.review_schema_version') IS NOT 2
    OR json_extract(NEW.acceptance_json,'$.voice_consent.review_schema_version') IS NOT 2
    OR length(COALESCE(json_extract(NEW.acceptance_json,'$.manifest_sha256'),'')) != 64
    OR json_extract(NEW.acceptance_json,'$.manifest_sha256') GLOB '*[^0-9a-f]*'
  ))
)
BEGIN
  SELECT RAISE(ABORT, 'slm_audio_asset_acceptance_required');
END;

CREATE TRIGGER slm_audio_assets_publish_requires_acceptance_update
BEFORE UPDATE OF status, acceptance_json, verified_at ON slm_audio_assets
WHEN NEW.status='published' AND (
  (NEW.release_scope='non_graded_practice' AND (
    NEW.pronunciation_verified != 0
    OR json_extract(NEW.acceptance_json,'$.schema_version') IS NOT 3
    OR json_extract(NEW.acceptance_json,'$.release_scope') IS NOT 'non_graded_practice'
    OR json_extract(NEW.acceptance_json,'$.pronunciation_verified') IS NOT 0
    OR json_extract(NEW.acceptance_json,'$.graded_eligible') IS NOT 0
    OR json_extract(NEW.acceptance_json,'$.sha256') IS NOT NEW.content_sha256
    OR json_extract(NEW.acceptance_json,'$.level') IS NOT NEW.level
    OR json_extract(NEW.acceptance_json,'$.word_id') IS NOT NEW.word_id
    OR length(COALESCE(json_extract(NEW.acceptance_json,'$.batch_sha256'),'')) != 64
    OR json_extract(NEW.acceptance_json,'$.batch_sha256') GLOB '*[^0-9a-f]*'
    OR length(COALESCE(json_extract(NEW.acceptance_json,'$.r2_upload_receipt_sha256'),'')) != 64
    OR json_extract(NEW.acceptance_json,'$.r2_upload_receipt_sha256') GLOB '*[^0-9a-f]*'
    OR length(COALESCE(json_extract(NEW.acceptance_json,'$.founder_attestation_sha256'),'')) != 64
    OR json_extract(NEW.acceptance_json,'$.founder_attestation_sha256') GLOB '*[^0-9a-f]*'
    OR length(COALESCE(json_extract(NEW.acceptance_json,'$.corpus_manifest_sha256'),'')) != 64
    OR json_extract(NEW.acceptance_json,'$.corpus_manifest_sha256') GLOB '*[^0-9a-f]*'
    OR length(COALESCE(json_extract(NEW.acceptance_json,'$.canonical_mappings_sha256'),'')) != 64
    OR json_extract(NEW.acceptance_json,'$.canonical_mappings_sha256') GLOB '*[^0-9a-f]*'
    OR json_extract(NEW.acceptance_json,'$.technical_qa') IS NOT 'PASS_AFINFO_MP3_24000HZ_MONO'
  ))
  OR (NEW.release_scope='graded' AND (
    NEW.pronunciation_verified != 1
    OR json_extract(NEW.acceptance_json,'$.schema_version') IS NOT 2
    OR json_extract(NEW.acceptance_json,'$.level') IS NOT NEW.level
    OR json_extract(NEW.acceptance_json,'$.word_id') IS NOT NEW.word_id
    OR json_extract(NEW.acceptance_json,'$.sha256') IS NOT NEW.content_sha256
    OR json_extract(NEW.acceptance_json,'$.mapping.status') IS NOT 'accepted'
    OR json_extract(NEW.acceptance_json,'$.pronunciation.status') IS NOT 'accepted'
    OR json_extract(NEW.acceptance_json,'$.acoustics.status') IS NOT 'accepted'
    OR json_extract(NEW.acceptance_json,'$.rights.status') IS NOT 'approved'
    OR json_extract(NEW.acceptance_json,'$.source_license.status') IS NOT 'approved'
    OR json_extract(NEW.acceptance_json,'$.voice_consent.status') IS NOT 'approved'
    OR json_extract(NEW.acceptance_json,'$.mapping.review_schema_version') IS NOT 2
    OR json_extract(NEW.acceptance_json,'$.pronunciation.review_schema_version') IS NOT 2
    OR json_extract(NEW.acceptance_json,'$.acoustics.review_schema_version') IS NOT 2
    OR json_extract(NEW.acceptance_json,'$.rights.review_schema_version') IS NOT 2
    OR json_extract(NEW.acceptance_json,'$.source_license.review_schema_version') IS NOT 2
    OR json_extract(NEW.acceptance_json,'$.voice_consent.review_schema_version') IS NOT 2
    OR length(COALESCE(json_extract(NEW.acceptance_json,'$.manifest_sha256'),'')) != 64
    OR json_extract(NEW.acceptance_json,'$.manifest_sha256') GLOB '*[^0-9a-f]*'
  ))
)
BEGIN
  SELECT RAISE(ABORT, 'slm_audio_asset_acceptance_required');
END;

CREATE TRIGGER slm_audio_assets_release_scope_immutable
BEFORE UPDATE OF release_scope, pronunciation_verified ON slm_audio_assets
WHEN NEW.release_scope IS NOT OLD.release_scope OR NEW.pronunciation_verified IS NOT OLD.pronunciation_verified
BEGIN
  SELECT RAISE(ABORT, 'slm_audio_asset_release_scope_immutable');
END;
