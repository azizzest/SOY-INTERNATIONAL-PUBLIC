-- Explicitly mark the single temporary QA learner provisioned by an
-- authenticated Founder. This does not change existing account rows.
ALTER TABLE users ADD COLUMN synthetic_qa INTEGER NOT NULL DEFAULT 0
  CHECK (synthetic_qa IN (0,1));

CREATE UNIQUE INDEX users_one_active_synthetic_qa_idx
  ON users(synthetic_qa)
  WHERE synthetic_qa=1 AND active=1;
