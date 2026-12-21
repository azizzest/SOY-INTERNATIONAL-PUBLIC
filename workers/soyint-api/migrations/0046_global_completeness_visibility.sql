-- Public structural schema only. Restricted data migrations require authorized provisioning.
DROP TRIGGER IF EXISTS university_completeness_university_insert;

DROP TRIGGER IF EXISTS university_completeness_university_update;

DROP TRIGGER IF EXISTS university_completeness_identity_change;

DROP TRIGGER IF EXISTS university_completeness_identity_update;

DROP TRIGGER IF EXISTS university_completeness_program_insert;

DROP TRIGGER IF EXISTS university_completeness_program_update;

DROP TRIGGER IF EXISTS university_completeness_program_delete;

DROP TRIGGER IF EXISTS university_completeness_fee_insert;

DROP TRIGGER IF EXISTS university_completeness_fee_update;

DROP TRIGGER IF EXISTS university_completeness_fee_delete;

DROP TRIGGER IF EXISTS university_completeness_intake_insert;

DROP TRIGGER IF EXISTS university_completeness_intake_update;

DROP TRIGGER IF EXISTS university_completeness_intake_delete;

DROP TRIGGER IF EXISTS university_completeness_requirement_insert;

DROP TRIGGER IF EXISTS university_completeness_requirement_update;

DROP TRIGGER IF EXISTS university_completeness_requirement_delete;

DROP TRIGGER IF EXISTS university_completeness_scholarship_insert;

DROP TRIGGER IF EXISTS university_completeness_scholarship_update;

DROP TRIGGER IF EXISTS university_completeness_scholarship_delete;

DROP TRIGGER IF EXISTS university_completeness_photo_insert;

DROP TRIGGER IF EXISTS university_completeness_photo_update;

DROP TRIGGER IF EXISTS university_completeness_photo_delete;

DROP TRIGGER IF EXISTS university_completeness_evidence_insert;

DROP VIEW university_completeness_v2;

CREATE VIEW university_completeness_v2 AS
WITH all_evidence AS (
  SELECT university_id,program_id,field_name,present,evidence_kind,source_sha256,source_locator_json,locale,source_phrase_sha256,target_sha256,created_at,batch_id FROM university_completeness_evidence
  UNION ALL
  SELECT s.university_id,NULL,j.key,CAST(j.value AS INTEGER),'supplier_presence',s.source_sha256,
    json_object('kind','workbook','sheet','Programs','row',s.source_row),NULL,NULL,NULL,0,'baseline'
  FROM university_completeness_seed_rows s,json_each(s.presence_json) j
  UNION ALL
  SELECT p.university_id,t.program_id,'translation',1,'draft_translation',t.source_sha256,
    json_object('kind','workbook','sheet','Programs','row',s.source_row),t.locale,t.source_phrase_sha256,t.target_sha256,0,'baseline'
  FROM university_translation_source_targets t JOIN university_programs p ON p.id=t.program_id
  JOIN university_completeness_seed_rows s ON s.university_id=p.university_id WHERE t.source_kind='draft_translation'
), ranked_evidence AS (
  SELECT e.*,ROW_NUMBER() OVER(PARTITION BY e.university_id,e.field_name,e.source_sha256,COALESCE(e.locale,''),COALESCE(e.source_phrase_sha256,COALESCE(json_extract(e.source_locator_json,'$.sheet'),'')||':'||COALESCE(json_extract(e.source_locator_json,'$.row'),e.program_id,'unlocated')) ORDER BY e.created_at DESC,e.batch_id DESC,e.present DESC) AS evidence_rank
  FROM all_evidence e
), current_evidence AS (
  SELECT university_id,program_id,field_name,present,evidence_kind,locale,source_phrase_sha256,target_sha256 FROM ranked_evidence WHERE evidence_rank=1
), evidence_presence AS (
  SELECT university_id,
    AVG(CASE WHEN field_name='descriptor' THEN present END) AS descriptor_coverage,
    AVG(CASE WHEN field_name='type' THEN present END) AS type_coverage,
    AVG(CASE WHEN field_name='location' THEN present END) AS location_coverage,
    AVG(CASE WHEN field_name='intake' THEN present END) AS intake_coverage,
    AVG(CASE WHEN field_name='deadline' THEN present END) AS deadline_coverage,
    AVG(CASE WHEN field_name='duration' THEN present END) AS duration_coverage,
    AVG(CASE WHEN field_name='tuition' THEN present END) AS tuition_coverage,
    AVG(CASE WHEN field_name='requirements' THEN present END) AS requirements_coverage,
    AVG(CASE WHEN field_name='age' THEN present END) AS age_coverage,
    AVG(CASE WHEN field_name='scholarship' THEN present END) AS scholarship_coverage,
    AVG(CASE WHEN field_name='accommodation' THEN present END) AS accommodation_coverage,
    AVG(CASE WHEN field_name='fees' THEN present END) AS fees_coverage,
    MAX(CASE WHEN field_name='photo' AND present=1 AND evidence_kind='approved_image' THEN 1 ELSE 0 END) AS photo_present
  FROM current_evidence GROUP BY university_id
), translation_locales AS (
  SELECT university_id,locale,
    COUNT(DISTINCT source_phrase_sha256) AS source_phrase_count,
    COUNT(DISTINCT CASE WHEN present=1 THEN target_sha256 END) AS unique_target_count
  FROM current_evidence WHERE field_name='translation' GROUP BY university_id,locale
), translation_coverage AS (
  SELECT university_id,
    MAX(CASE WHEN locale='en' THEN MIN(1.0,unique_target_count*1.0/NULLIF(source_phrase_count,0)) END) AS en_coverage,
    MAX(CASE WHEN locale='ru' THEN MIN(1.0,unique_target_count*1.0/NULLIF(source_phrase_count,0)) END) AS ru_coverage,
    MAX(CASE WHEN locale='tj' THEN MIN(1.0,unique_target_count*1.0/NULLIF(source_phrase_count,0)) END) AS tj_coverage
  FROM translation_locales GROUP BY university_id
), facts AS (
  SELECT u.id,u.public_id,u.status,u.public_visible,
    COALESCE(i.identity_status,'unverified') AS identity_status,
    CASE WHEN i.identity_status='verified' THEN 15 WHEN i.identity_status='provisional' THEN 8 ELSE 0 END AS identity_points,
    CASE WHEN ep.descriptor_coverage IS NOT NULL THEN ROUND(ep.descriptor_coverage*8,2) ELSE 0 END AS descriptor_points,
    CASE WHEN ep.type_coverage IS NOT NULL THEN ROUND(ep.type_coverage*4,2) WHEN EXISTS(SELECT 1 FROM university_programs p WHERE p.university_id=u.id AND COALESCE(NULLIF(p.catalog_type,''),NULLIF(p.program_type,'')) IS NOT NULL) THEN 4 ELSE 0 END AS type_points,
    CASE WHEN length(trim(COALESCE(u.city,'')))>0 OR length(trim(COALESCE(u.province,'')))>0 THEN 5 WHEN ep.location_coverage IS NOT NULL THEN ROUND(ep.location_coverage*5,2) ELSE 0 END AS location_points,
    CASE WHEN ep.intake_coverage IS NOT NULL THEN ROUND(ep.intake_coverage*7,2) WHEN EXISTS(SELECT 1 FROM university_program_intakes t WHERE t.university_id=u.id AND length(trim(COALESCE(t.intake_label,'')))>0) THEN 7 ELSE 0 END AS intake_points,
    CASE WHEN ep.deadline_coverage IS NOT NULL THEN ROUND(ep.deadline_coverage*7,2) WHEN EXISTS(SELECT 1 FROM university_program_intakes t WHERE t.university_id=u.id AND t.application_deadline IS NOT NULL) THEN 7 ELSE 0 END AS deadline_points,
    CASE WHEN ep.duration_coverage IS NOT NULL THEN ROUND(ep.duration_coverage*4,2) WHEN EXISTS(SELECT 1 FROM university_programs p WHERE p.university_id=u.id AND p.duration_json IS NOT NULL AND p.duration_json NOT IN ('','{}','null')) THEN 4 ELSE 0 END AS duration_points,
    CASE WHEN ep.tuition_coverage IS NOT NULL THEN ROUND(ep.tuition_coverage*10,2) WHEN EXISTS(SELECT 1 FROM university_program_fees f WHERE f.university_id=u.id AND f.fee_type='tuition' AND f.presence_status='specified') THEN 10 ELSE 0 END AS tuition_points,
    CASE WHEN ep.requirements_coverage IS NOT NULL THEN ROUND(ep.requirements_coverage*10,2) WHEN EXISTS(SELECT 1 FROM university_admission_requirements r JOIN university_programs p ON p.id=r.program_id WHERE p.university_id=u.id AND r.presence_status IN ('specified','not_required')) THEN 10 ELSE 0 END AS requirements_points,
    CASE WHEN ep.age_coverage IS NOT NULL THEN ROUND(ep.age_coverage*4,2) WHEN EXISTS(SELECT 1 FROM university_admission_requirements r JOIN university_programs p ON p.id=r.program_id WHERE p.university_id=u.id AND r.requirement_type='age' AND r.presence_status IN ('specified','not_required')) THEN 4 ELSE 0 END AS age_points,
    CASE WHEN ep.scholarship_coverage IS NOT NULL THEN ROUND(ep.scholarship_coverage*4,2) WHEN EXISTS(SELECT 1 FROM university_scholarships s WHERE s.university_id=u.id) THEN 4 ELSE 0 END AS scholarship_points,
    CASE WHEN ep.accommodation_coverage IS NOT NULL THEN ROUND(ep.accommodation_coverage*4,2) WHEN EXISTS(SELECT 1 FROM university_program_fees f WHERE f.university_id=u.id AND f.fee_type='accommodation' AND f.presence_status IN ('specified','not_applicable')) THEN 4 ELSE 0 END AS accommodation_points,
    CASE WHEN ep.fees_coverage IS NOT NULL THEN ROUND(ep.fees_coverage*4,2) WHEN EXISTS(SELECT 1 FROM university_program_fees f WHERE f.university_id=u.id AND f.fee_type IN ('application','registration','insurance','other') AND f.presence_status IN ('specified','not_applicable')) THEN 4 ELSE 0 END AS fees_points,
    ROUND((COALESCE(tc.en_coverage,0)+COALESCE(tc.ru_coverage,0)+COALESCE(tc.tj_coverage,0))*4,2) AS translation_points,
    CASE WHEN COALESCE(ep.photo_present,0)=1 OR EXISTS(SELECT 1 FROM university_program_photos ph JOIN university_programs p ON p.id=ph.program_id WHERE p.university_id=u.id AND ph.publication_status='Published' AND ph.rights_status='founder_confirmed' AND ph.published=1 AND ph.verified_by_founder=1 AND ph.rights_confirmed=1 AND ph.asset_sha256 IS NOT NULL) THEN 2 ELSE 0 END AS photo_points
  FROM admin_universities u LEFT JOIN university_identity_assessments i ON i.university_id=u.id LEFT JOIN evidence_presence ep ON ep.university_id=u.id LEFT JOIN translation_coverage tc ON tc.university_id=u.id
), scored AS (
  SELECT *,identity_points+descriptor_points+type_points+location_points+intake_points+deadline_points+duration_points+tuition_points+requirements_points+age_points+scholarship_points+accommodation_points+fees_points+translation_points+photo_points AS raw_score
  FROM facts
), relative AS (
  SELECT *,MAX(CASE WHEN identity_status='verified' THEN raw_score END) OVER() AS benchmark_score FROM scored
)
SELECT id,public_id,identity_status,raw_score,benchmark_score,
  CASE WHEN benchmark_score>0 THEN MIN(100,CAST(raw_score*100.0/benchmark_score AS INTEGER)) ELSE 0 END AS score,
  CASE WHEN identity_status='verified' AND status='Published' AND benchmark_score>0 AND raw_score*2>=benchmark_score THEN 1 ELSE 0 END AS eligible_public,
  json_object('identity',identity_points,'descriptor',descriptor_points,'type',type_points,'location',location_points,'intake',intake_points,'deadline',deadline_points,'duration',duration_points,'tuition',tuition_points,'requirements',requirements_points,'age',age_points,'scholarship',scholarship_points,'accommodation',accommodation_points,'fees',fees_points,'translation',translation_points,'approved_photo',photo_points) AS field_scores_json,
  json_array(
    CASE WHEN identity_status!='verified' THEN 'reliable_identity' END,
    CASE WHEN descriptor_points=0 THEN 'program_or_location_descriptor' END,
    CASE WHEN type_points=0 THEN 'program_type' END,
    CASE WHEN location_points=0 THEN 'location' END,
    CASE WHEN intake_points=0 THEN 'intake' END,
    CASE WHEN deadline_points=0 THEN 'application_deadline' END,
    CASE WHEN duration_points=0 THEN 'duration' END,
    CASE WHEN tuition_points=0 THEN 'tuition' END,
    CASE WHEN requirements_points=0 THEN 'requirements' END,
    CASE WHEN age_points=0 THEN 'age' END,
    CASE WHEN scholarship_points=0 THEN 'scholarship' END,
    CASE WHEN accommodation_points=0 THEN 'accommodation' END,
    CASE WHEN fees_points=0 THEN 'application_or_other_fees' END,
    CASE WHEN translation_points<12 THEN 'en_ru_tj_program_label_draft' END,
    CASE WHEN photo_points=0 THEN 'approved_photo' END
  ) AS missing_field_slots
FROM relative;

CREATE TABLE university_completeness_visibility_cache (
  university_id TEXT PRIMARY KEY,
  eligible_public INTEGER NOT NULL CHECK(eligible_public IN (0,1))
);

CREATE TABLE university_completeness_refresh (
  id INTEGER PRIMARY KEY CHECK(id=1),
  revision INTEGER NOT NULL,
  suspended INTEGER NOT NULL DEFAULT 0 CHECK(suspended IN (0,1))
);

DROP TRIGGER IF EXISTS university_visibility_guard_update;

CREATE TRIGGER university_visibility_guard_update
BEFORE UPDATE OF public_visible ON admin_universities WHEN NEW.public_visible=1 AND NOT EXISTS(
  SELECT 1 FROM university_completeness_visibility_cache WHERE university_id=NEW.id AND eligible_public=1
) BEGIN SELECT RAISE(ABORT,'university completeness policy blocks public visibility'); END;

CREATE TRIGGER university_completeness_refresh_all AFTER UPDATE OF revision ON university_completeness_refresh BEGIN
  INSERT INTO university_completeness_visibility_cache(university_id,eligible_public)
    SELECT id,eligible_public FROM university_completeness_v2 WHERE 1
    ON CONFLICT(university_id) DO UPDATE SET eligible_public=excluded.eligible_public
      WHERE eligible_public<>excluded.eligible_public;
    DELETE FROM university_completeness_visibility_cache
     WHERE university_id NOT IN (SELECT id FROM admin_universities);
    UPDATE admin_universities SET public_visible=(
      SELECT eligible_public FROM university_completeness_visibility_cache WHERE university_id=admin_universities.id
    ) WHERE public_visible<>(
      SELECT eligible_public FROM university_completeness_visibility_cache WHERE university_id=admin_universities.id
    );
END;

CREATE TRIGGER university_completeness_university_insert AFTER INSERT ON admin_universities BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_university_update AFTER UPDATE OF name,name_en,name_zh,city,province,country,payload_json,status,source_reference_json ON admin_universities BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_university_delete AFTER DELETE ON admin_universities BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_identity_change AFTER INSERT ON university_identity_assessments BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_identity_update AFTER UPDATE ON university_identity_assessments BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_program_insert AFTER INSERT ON university_programs BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_program_update AFTER UPDATE OF university_id,status,catalog_type,program_type,duration_json ON university_programs BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_program_delete AFTER DELETE ON university_programs BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_evidence_insert AFTER INSERT ON university_completeness_evidence BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_fee_insert AFTER INSERT ON university_program_fees BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_fee_update AFTER UPDATE ON university_program_fees BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_fee_delete AFTER DELETE ON university_program_fees BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_intake_insert AFTER INSERT ON university_program_intakes BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_intake_update AFTER UPDATE ON university_program_intakes BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_intake_delete AFTER DELETE ON university_program_intakes BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_requirement_insert AFTER INSERT ON university_admission_requirements BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_requirement_update AFTER UPDATE ON university_admission_requirements BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_requirement_delete AFTER DELETE ON university_admission_requirements BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_scholarship_insert AFTER INSERT ON university_scholarships BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_scholarship_update AFTER UPDATE ON university_scholarships BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_scholarship_delete AFTER DELETE ON university_scholarships BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_photo_insert AFTER INSERT ON university_program_photos BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_photo_update AFTER UPDATE ON university_program_photos BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;

CREATE TRIGGER university_completeness_photo_delete AFTER DELETE ON university_program_photos BEGIN
  UPDATE university_completeness_refresh SET revision=revision+1 WHERE id=1 AND suspended=0;
END;
