-- A same-mapping retry must retain the original upsert behavior for graded rows.
DROP TRIGGER slm_audio_assets_shared_object_guard;
CREATE TRIGGER slm_audio_assets_shared_object_guard
BEFORE INSERT ON slm_audio_assets
WHEN EXISTS (
  SELECT 1 FROM slm_audio_assets a WHERE a.storage_key=NEW.storage_key
  AND (a.level!=NEW.level OR a.word_id!=NEW.word_id)
  AND (a.release_scope!='non_graded_practice' OR NEW.release_scope!='non_graded_practice'
   OR a.content_sha256!=NEW.content_sha256 OR a.byte_length!=NEW.byte_length
   OR a.media_type!=NEW.media_type OR a.language!=NEW.language
   OR a.pronunciation_type!=NEW.pronunciation_type)
)
BEGIN
  SELECT RAISE(ABORT,'slm_audio_shared_object_conflict');
END;
