CREATE TABLE IF NOT EXISTS social_links (
  platform TEXT PRIMARY KEY CHECK (platform IN ('instagram','telegram','tiktok','youtube','linkedin','facebook','support_bot')),
  url TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);

INSERT INTO social_links(platform,url,updated_at,updated_by) VALUES
  ('instagram','https://www.instagram.com/soyint.global/',0,'migration'),
  ('telegram','https://t.me/SOYINT_TG',0,'migration'),
  ('tiktok','https://www.tiktok.com/@soy.int',0,'migration'),
  ('youtube','',0,'migration'),
  ('linkedin','',0,'migration'),
  ('facebook','',0,'migration'),
  ('support_bot','https://t.me/soyint_support_bot',0,'migration')
ON CONFLICT(platform) DO NOTHING;
