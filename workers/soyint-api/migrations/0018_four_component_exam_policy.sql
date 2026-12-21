-- Version the newly approved four-component final examination. Existing
-- attempts, outcomes, certificates and their historical policy versions stay as recorded.
UPDATE course_certification_policies
SET final_exam_percent=90,
    policy_version='3.0',
    approval_source='Founder-approved SOY Learning Method four-component examination',
    approved_by_admin_id=NULL,
    approved_at=CAST(strftime('%s','now') AS INTEGER)
WHERE level BETWEEN 1 AND 4 AND policy_version='2.0';

INSERT OR IGNORE INTO course_certification_policy_history
  (id,level,policy_version,policy_json,event,approval_source,actor_admin_id,created_at)
SELECT 'founder-approved-v3.0-hsk-'||level,level,'3.0',
       json_object('lesson_completion_percent',lesson_completion_percent,
                   'vocabulary_mastery_percent',vocabulary_mastery_percent,
                   'writing_mastery_percent',writing_mastery_percent,
                   'final_exam_percent',final_exam_percent,
                   'final_exam_format','soy-learning-four-component-v1',
                   'word_pass_components',4,
                   'word_pass_minimum_correct',3,
                   'initial_assessment_percent',60,
                   'delayed_assessment_percent',90,
                   'final_sample_percent',30,
                   'final_assessment_percent',90),
       'founder_updated',approval_source,NULL,approved_at
FROM course_certification_policies WHERE policy_version='3.0';
