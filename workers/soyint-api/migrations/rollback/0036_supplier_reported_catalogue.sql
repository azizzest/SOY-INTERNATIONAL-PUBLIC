-- Data-preserving rollback: archive the exact imported projections and their
-- private provenance before removing the public overlay. Keep the archive table
-- for an exact re-application; do not delete code mappings or applications.
INSERT OR IGNORE INTO university_catalogue_recovery_archive(
  candidate_sha256,program_id,university_id,soy_program_code,supplier_reported_json,provenance_json,archived_at
)
SELECT sp.candidate_sha256,p.id,p.university_id,cr.soy_program_code,p.supplier_reported_json,sp.provenance_json,unixepoch()
FROM university_program_source_provenance sp
JOIN university_programs p ON p.id=sp.program_id
JOIN university_program_code_registry cr ON cr.internal_program_id=p.id AND cr.university_id=p.university_id
WHERE p.supplier_reported_json IS NOT NULL;

DROP TABLE university_program_source_provenance;
DROP TABLE university_catalogue_recovery_batches;
ALTER TABLE university_programs DROP COLUMN supplier_reported_json;
