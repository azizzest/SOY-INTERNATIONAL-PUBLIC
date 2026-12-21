-- Additive fields required by the public catalog projection and filters.
-- Values remain NULL when they have not been confirmed; no old records are backfilled.
ALTER TABLE admin_universities ADD COLUMN public_id TEXT;
ALTER TABLE admin_universities ADD COLUMN province TEXT;
ALTER TABLE admin_universities ADD COLUMN public_visible INTEGER NOT NULL DEFAULT 0 CHECK (public_visible IN (0,1));
CREATE UNIQUE INDEX IF NOT EXISTS admin_universities_public_id_idx ON admin_universities(public_id) WHERE public_id IS NOT NULL;

ALTER TABLE university_programs ADD COLUMN catalog_type TEXT
  CHECK (catalog_type IS NULL OR catalog_type IN ('language','foundation','bachelor','master','phd'));
