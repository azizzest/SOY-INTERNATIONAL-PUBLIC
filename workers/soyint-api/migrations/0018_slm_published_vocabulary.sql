-- Preserve existing memberships and progress while attaching the reviewed
-- publication projection for each level-specific vocabulary record.
ALTER TABLE slm_curriculum_memberships
ADD COLUMN public_payload_json TEXT CHECK(public_payload_json IS NULL OR json_valid(public_payload_json));
