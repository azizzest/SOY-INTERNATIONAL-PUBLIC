-- Playback is available only when each manifest row records all required review gates.
-- Existing assets stay unplayable until their acceptance evidence is populated.
ALTER TABLE slm_audio_assets
  ADD COLUMN acceptance_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(acceptance_json));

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
  json_extract(NEW.acceptance_json,'$.schema_version') IS NOT 1
  OR json_extract(NEW.acceptance_json,'$.level') IS NOT NEW.level
  OR json_extract(NEW.acceptance_json,'$.word_id') IS NOT NEW.word_id
  OR json_extract(NEW.acceptance_json,'$.sha256') IS NOT NEW.content_sha256
  OR json_extract(NEW.acceptance_json,'$.mapping.status') IS NOT 'accepted'
  OR json_extract(NEW.acceptance_json,'$.pronunciation.status') IS NOT 'accepted'
  OR json_extract(NEW.acceptance_json,'$.acoustics.status') IS NOT 'accepted'
  OR json_extract(NEW.acceptance_json,'$.rights.status') IS NOT 'approved'
  OR json_extract(NEW.acceptance_json,'$.source_license.status') IS NOT 'approved'
  OR json_extract(NEW.acceptance_json,'$.voice_consent.status') IS NOT 'approved'
  OR COALESCE(json_extract(NEW.acceptance_json,'$.mapping.reviewer_id'),'')=''
  OR COALESCE(json_extract(NEW.acceptance_json,'$.pronunciation.reviewer_id'),'')=''
  OR COALESCE(json_extract(NEW.acceptance_json,'$.acoustics.reviewer_id'),'')=''
  OR COALESCE(json_extract(NEW.acceptance_json,'$.rights.reviewer_id'),'')=''
  OR COALESCE(json_extract(NEW.acceptance_json,'$.source_license.reviewer_id'),'')=''
  OR COALESCE(json_extract(NEW.acceptance_json,'$.voice_consent.reviewer_id'),'')=''
  OR json_type(NEW.acceptance_json,'$.mapping.reviewed_at') IS NOT 'integer' OR json_extract(NEW.acceptance_json,'$.mapping.reviewed_at')<=0
  OR json_type(NEW.acceptance_json,'$.pronunciation.reviewed_at') IS NOT 'integer' OR json_extract(NEW.acceptance_json,'$.pronunciation.reviewed_at')<=0
  OR json_type(NEW.acceptance_json,'$.acoustics.reviewed_at') IS NOT 'integer' OR json_extract(NEW.acceptance_json,'$.acoustics.reviewed_at')<=0
  OR json_type(NEW.acceptance_json,'$.rights.reviewed_at') IS NOT 'integer' OR json_extract(NEW.acceptance_json,'$.rights.reviewed_at')<=0
  OR json_type(NEW.acceptance_json,'$.source_license.reviewed_at') IS NOT 'integer' OR json_extract(NEW.acceptance_json,'$.source_license.reviewed_at')<=0
  OR json_type(NEW.acceptance_json,'$.voice_consent.reviewed_at') IS NOT 'integer' OR json_extract(NEW.acceptance_json,'$.voice_consent.reviewed_at')<=0
)
BEGIN
  SELECT RAISE(ABORT, 'slm_audio_asset_acceptance_required');
END;

CREATE TRIGGER slm_audio_assets_publish_requires_acceptance_update
BEFORE UPDATE OF status, acceptance_json, verified_at ON slm_audio_assets
WHEN NEW.status='published' AND (
  json_extract(NEW.acceptance_json,'$.schema_version') IS NOT 1
  OR json_extract(NEW.acceptance_json,'$.level') IS NOT NEW.level
  OR json_extract(NEW.acceptance_json,'$.word_id') IS NOT NEW.word_id
  OR json_extract(NEW.acceptance_json,'$.sha256') IS NOT NEW.content_sha256
  OR json_extract(NEW.acceptance_json,'$.mapping.status') IS NOT 'accepted'
  OR json_extract(NEW.acceptance_json,'$.pronunciation.status') IS NOT 'accepted'
  OR json_extract(NEW.acceptance_json,'$.acoustics.status') IS NOT 'accepted'
  OR json_extract(NEW.acceptance_json,'$.rights.status') IS NOT 'approved'
  OR json_extract(NEW.acceptance_json,'$.source_license.status') IS NOT 'approved'
  OR json_extract(NEW.acceptance_json,'$.voice_consent.status') IS NOT 'approved'
  OR COALESCE(json_extract(NEW.acceptance_json,'$.mapping.reviewer_id'),'')=''
  OR COALESCE(json_extract(NEW.acceptance_json,'$.pronunciation.reviewer_id'),'')=''
  OR COALESCE(json_extract(NEW.acceptance_json,'$.acoustics.reviewer_id'),'')=''
  OR COALESCE(json_extract(NEW.acceptance_json,'$.rights.reviewer_id'),'')=''
  OR COALESCE(json_extract(NEW.acceptance_json,'$.source_license.reviewer_id'),'')=''
  OR COALESCE(json_extract(NEW.acceptance_json,'$.voice_consent.reviewer_id'),'')=''
  OR json_type(NEW.acceptance_json,'$.mapping.reviewed_at') IS NOT 'integer' OR json_extract(NEW.acceptance_json,'$.mapping.reviewed_at')<=0
  OR json_type(NEW.acceptance_json,'$.pronunciation.reviewed_at') IS NOT 'integer' OR json_extract(NEW.acceptance_json,'$.pronunciation.reviewed_at')<=0
  OR json_type(NEW.acceptance_json,'$.acoustics.reviewed_at') IS NOT 'integer' OR json_extract(NEW.acceptance_json,'$.acoustics.reviewed_at')<=0
  OR json_type(NEW.acceptance_json,'$.rights.reviewed_at') IS NOT 'integer' OR json_extract(NEW.acceptance_json,'$.rights.reviewed_at')<=0
  OR json_type(NEW.acceptance_json,'$.source_license.reviewed_at') IS NOT 'integer' OR json_extract(NEW.acceptance_json,'$.source_license.reviewed_at')<=0
  OR json_type(NEW.acceptance_json,'$.voice_consent.reviewed_at') IS NOT 'integer' OR json_extract(NEW.acceptance_json,'$.voice_consent.reviewed_at')<=0
)
BEGIN
  SELECT RAISE(ABORT, 'slm_audio_asset_acceptance_required');
END;
