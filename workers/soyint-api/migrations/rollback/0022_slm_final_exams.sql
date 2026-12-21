DROP INDEX IF EXISTS slm_final_exam_one_active_idx;
ALTER TABLE slm_final_exams DROP COLUMN question_position;
ALTER TABLE slm_final_exams DROP COLUMN section;
ALTER TABLE slm_final_exams DROP COLUMN revision;
