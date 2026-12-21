CREATE TABLE IF NOT EXISTS email_change_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  new_email TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  claim_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS email_change_tokens_user_idx ON email_change_tokens(user_id, created_at);
CREATE INDEX IF NOT EXISTS email_change_tokens_expiry_idx ON email_change_tokens(expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS email_change_tokens_one_pending_per_user_idx
  ON email_change_tokens(user_id) WHERE used_at IS NULL;
