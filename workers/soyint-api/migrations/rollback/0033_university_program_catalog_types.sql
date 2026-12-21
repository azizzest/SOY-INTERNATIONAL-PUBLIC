-- Apply only before writing catalogue type overrides. Preserve programme rows,
-- applications, and stable IDs; this removes the additive override capability.
DROP INDEX IF EXISTS university_program_catalog_type_idx;
DROP TABLE IF EXISTS university_program_catalog_types;
