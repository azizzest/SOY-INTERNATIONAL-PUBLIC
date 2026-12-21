-- Additive private curriculum store. Public Pages bundles are removed only
-- after this table is populated and the authenticated API is deployed.
CREATE TABLE IF NOT EXISTS curriculum_words (
  level TEXT NOT NULL CHECK (level IN ('1','2','3','4')),
  ordinal INTEGER NOT NULL,
  word_id TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (level, ordinal)
);
CREATE INDEX IF NOT EXISTS curriculum_words_level_word_idx ON curriculum_words(level, word_id);
