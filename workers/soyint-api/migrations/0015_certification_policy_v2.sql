-- Founder directive 2026-11-27. Preserve learner progress, awards and policy history.
-- Retired lesson/Writing thresholds are zero; only vocabulary and exam qualify.
UPDATE course_certification_policies
SET lesson_completion_percent=0,vocabulary_mastery_percent=100,
    writing_mastery_percent=0,final_exam_percent=85,policy_version='2.0',
    approval_source='Founder Blocker Resolution Order 2026-11-27',
    approved_by_admin_id=NULL,approved_at=1795737600
WHERE level BETWEEN 1 AND 4 AND policy_version='1.0';
INSERT INTO course_certification_policy_history
(id,level,policy_version,policy_json,event,approval_source,created_at)
SELECT 'founder-approved-v2.0-hsk-'||level,level,policy_version,
 json_object('vocabulary_mastery_percent',100,'final_exam_percent',85,
             'lesson_required',json('false'),'writing_required',json('false'),'qr_codes',json('false')),
 'founder_updated',approval_source,approved_at
FROM course_certification_policies WHERE policy_version='2.0';
