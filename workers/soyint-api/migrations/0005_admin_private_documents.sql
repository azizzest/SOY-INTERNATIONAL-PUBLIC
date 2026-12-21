-- Additive, Founder-only private records and document storage.
-- Existing rows in an already-provisioned university_private_records table are preserved.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS university_private_records (
  id TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS admin_private_documents (
  id TEXT PRIMARY KEY,
  original_filename TEXT NOT NULL,
  content_type TEXT NOT NULL CHECK (content_type IN ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  byte_count INTEGER NOT NULL CHECK (byte_count > 0 AND byte_count <= 1048576),
  sha256 TEXT NOT NULL,
  document_bytes BLOB NOT NULL,
  uploaded_by_admin_id TEXT NOT NULL REFERENCES admin_users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_private_documents_created_idx ON admin_private_documents(created_at DESC);
