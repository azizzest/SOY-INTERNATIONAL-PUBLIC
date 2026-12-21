CREATE TABLE IF NOT EXISTS slm_listening_practice_assets (
 asset_id TEXT PRIMARY KEY CHECK(length(asset_id)=32),
 kind TEXT NOT NULL CHECK(kind IN ('sentence','character')),
 text TEXT NOT NULL,
 sha256 TEXT NOT NULL,
 bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 2000000),
 media_type TEXT NOT NULL CHECK(media_type='audio/mpeg'),
 storage_key TEXT NOT NULL,
 object_etag TEXT NOT NULL,
 batch_sha256 TEXT NOT NULL,
 release_scope TEXT NOT NULL CHECK(release_scope='non_graded_practice'),
 pronunciation_verified INTEGER NOT NULL CHECK(pronunciation_verified=0),
 standalone INTEGER NOT NULL DEFAULT 0 CHECK(standalone IN (0,1))
);
CREATE TABLE IF NOT EXISTS slm_listening_practice_words (
 level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
 word_id TEXT NOT NULL,
 asset_id TEXT NOT NULL REFERENCES slm_listening_practice_assets(asset_id),
 PRIMARY KEY(level,word_id,asset_id),
 FOREIGN KEY(level,word_id) REFERENCES slm_curriculum_memberships(level,word_id)
);
CREATE INDEX IF NOT EXISTS slm_listening_practice_asset_words_idx ON slm_listening_practice_words(asset_id,level,word_id);
