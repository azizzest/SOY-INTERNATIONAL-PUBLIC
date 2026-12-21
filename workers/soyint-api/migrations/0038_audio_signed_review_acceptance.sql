-- Practice release is explicitly non-graded; graded rows still require signed per-asset reviews.
CREATE TABLE IF NOT EXISTS slm_audio_publish_guard (
  guard_id TEXT PRIMARY KEY,
  assertion INTEGER NOT NULL CHECK(assertion=1)
);

ALTER TABLE slm_audio_assets
  ADD COLUMN release_scope TEXT NOT NULL DEFAULT 'graded' CHECK(release_scope IN ('graded','non_graded_practice'));
ALTER TABLE slm_audio_assets
  ADD COLUMN pronunciation_verified INTEGER NOT NULL DEFAULT 0 CHECK(pronunciation_verified IN (0,1));

DROP TRIGGER IF EXISTS slm_audio_assets_publish_requires_acceptance_insert;
DROP TRIGGER IF EXISTS slm_audio_assets_publish_requires_acceptance_update;

CREATE TRIGGER slm_audio_assets_release_scope_immutable
BEFORE UPDATE OF release_scope, pronunciation_verified ON slm_audio_assets
WHEN NEW.release_scope IS NOT OLD.release_scope OR NEW.pronunciation_verified IS NOT OLD.pronunciation_verified
BEGIN
  SELECT RAISE(ABORT, 'slm_audio_asset_release_scope_immutable');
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
