DROP TRIGGER IF EXISTS slm_audio_assets_publish_requires_acceptance_update;
DROP TRIGGER IF EXISTS slm_audio_assets_publish_requires_acceptance_insert;
DROP TRIGGER IF EXISTS slm_audio_assets_delete_forbidden;
DROP TRIGGER IF EXISTS slm_audio_assets_mapping_immutable;
UPDATE slm_audio_assets SET status='draft', verified_at=NULL;
ALTER TABLE slm_audio_assets DROP COLUMN acceptance_json;
