-- Public structural schema only. Restricted data migrations require authorized provisioning.
CREATE TABLE university_completeness_score_cache (
  id TEXT PRIMARY KEY,
  identity_status TEXT NOT NULL,
  raw_score REAL NOT NULL,
  benchmark_score REAL,
  score INTEGER NOT NULL,
  eligible_public INTEGER NOT NULL CHECK(eligible_public IN (0,1)),
  field_scores_json TEXT NOT NULL,
  missing_field_slots TEXT NOT NULL
);

DROP TRIGGER IF EXISTS university_completeness_refresh_all;

CREATE TRIGGER university_completeness_refresh_all AFTER UPDATE OF revision ON university_completeness_refresh BEGIN
  INSERT INTO university_completeness_score_cache(
    id,identity_status,raw_score,benchmark_score,score,eligible_public,field_scores_json,missing_field_slots
  )
  SELECT id,identity_status,raw_score,benchmark_score,score,eligible_public,field_scores_json,missing_field_slots
  FROM university_completeness_v2 WHERE 1
  ON CONFLICT(id) DO UPDATE SET
    identity_status=excluded.identity_status,
    raw_score=excluded.raw_score,
    benchmark_score=excluded.benchmark_score,
    score=excluded.score,
    eligible_public=excluded.eligible_public,
    field_scores_json=excluded.field_scores_json,
    missing_field_slots=excluded.missing_field_slots
  WHERE identity_status<>excluded.identity_status
     OR raw_score<>excluded.raw_score
     OR benchmark_score IS NOT excluded.benchmark_score
     OR score<>excluded.score
     OR eligible_public<>excluded.eligible_public
     OR field_scores_json<>excluded.field_scores_json
     OR missing_field_slots<>excluded.missing_field_slots;

  DELETE FROM university_completeness_score_cache
   WHERE id NOT IN (SELECT id FROM admin_universities);

  INSERT INTO university_completeness_visibility_cache(university_id,eligible_public)
    SELECT id,eligible_public FROM university_completeness_score_cache WHERE 1
    ON CONFLICT(university_id) DO UPDATE SET eligible_public=excluded.eligible_public
      WHERE eligible_public<>excluded.eligible_public;
  DELETE FROM university_completeness_visibility_cache
   WHERE university_id NOT IN (SELECT id FROM admin_universities);

  UPDATE admin_universities SET public_visible=(
    SELECT eligible_public FROM university_completeness_score_cache WHERE id=admin_universities.id
  ) WHERE public_visible<>(
    SELECT eligible_public FROM university_completeness_score_cache WHERE id=admin_universities.id
  );
END;
