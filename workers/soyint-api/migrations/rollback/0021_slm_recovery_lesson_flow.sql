-- Remove the query index and recovery marker. Keep recovery lesson-word links
-- unconstrained by the active pool: those rows now also preserve history after
-- a learner masters and removes a word from that pool.
DROP INDEX IF EXISTS slm_recovery_pool_generation_idx;
ALTER TABLE slm_lessons DROP COLUMN is_recovery;
