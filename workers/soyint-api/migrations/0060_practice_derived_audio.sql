CREATE TABLE slm_practice_derived_audio (
  asset_id TEXT PRIMARY KEY,
  level INTEGER,
  word_id TEXT,
  character_codepoint TEXT,
  storage_key TEXT NOT NULL UNIQUE,
  content_sha256 TEXT NOT NULL,
  byte_length INTEGER NOT NULL,
  source_sha256 TEXT NOT NULL,
  manifest_sha256 TEXT NOT NULL,
  provenance_json TEXT NOT NULL CHECK(json_valid(provenance_json)),
  created_at INTEGER NOT NULL,
  UNIQUE(level, word_id),
  CHECK((level BETWEEN 1 AND 4 AND word_id IS NOT NULL AND character_codepoint IS NULL)
     OR (level IS NULL AND word_id IS NULL AND character_codepoint IS NOT NULL))
);
CREATE TABLE slm_practice_derived_access (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  requested_at INTEGER NOT NULL
);
CREATE INDEX slm_practice_derived_access_user_time ON slm_practice_derived_access(user_id, requested_at);
