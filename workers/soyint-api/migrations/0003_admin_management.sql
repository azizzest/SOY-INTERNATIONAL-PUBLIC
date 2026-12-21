-- Additive administration workspace. These tables do not alter learner or
-- published curriculum records; published static content remains immutable.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS admin_content_drafts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('vocabulary','example','translation','lesson')),
  canonical_id TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'und' CHECK (locale IN ('und','en','ru','tj')),
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Review','Published','Archived')),
  author_admin_id TEXT NOT NULL REFERENCES admin_users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  published_at INTEGER
);
CREATE INDEX IF NOT EXISTS admin_content_drafts_status_idx ON admin_content_drafts(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS admin_content_drafts_target_idx ON admin_content_drafts(canonical_id, kind, locale);

CREATE TABLE IF NOT EXISTS admin_universities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT 'China',
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Review','Published','Archived')),
  author_admin_id TEXT NOT NULL REFERENCES admin_users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  published_at INTEGER
);
CREATE INDEX IF NOT EXISTS admin_universities_status_idx ON admin_universities(status, updated_at DESC);
