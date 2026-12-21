-- Add private optimized image blobs and Founder publication controls to the existing metadata schema.
-- Existing photo references are retained; newly uploaded assets remain draft until explicit approval.
CREATE TABLE IF NOT EXISTS university_program_photo_assets (
  sha256 TEXT PRIMARY KEY CHECK(length(sha256)=64),
  mime_type TEXT NOT NULL CHECK(mime_type='image/webp'),
  bytes BLOB NOT NULL CHECK(length(bytes)<=524288),
  created_at INTEGER NOT NULL
);
ALTER TABLE university_program_photos ADD COLUMN asset_sha256 TEXT REFERENCES university_program_photo_assets(sha256);
ALTER TABLE university_program_photos ADD COLUMN verified_by_founder INTEGER NOT NULL DEFAULT 0 CHECK(verified_by_founder IN (0,1));
ALTER TABLE university_program_photos ADD COLUMN published INTEGER NOT NULL DEFAULT 0 CHECK(published IN (0,1));
ALTER TABLE university_program_photos ADD COLUMN rights_confirmed INTEGER NOT NULL DEFAULT 0 CHECK(rights_confirmed IN (0,1));
CREATE INDEX IF NOT EXISTS university_program_photo_assets_sha_idx ON university_program_photo_assets(sha256);
