-- Maintain the immutable-course denominator as lessons change.
CREATE TABLE slm_regular_lesson_counts (
  level INTEGER PRIMARY KEY CHECK(level BETWEEN 1 AND 6),
  lesson_count INTEGER NOT NULL CHECK(lesson_count >= 0)
);
INSERT INTO slm_regular_lesson_counts(level,lesson_count)
SELECT level,COUNT(*) FROM slm_lessons WHERE is_recovery=0 GROUP BY level;

CREATE TRIGGER slm_regular_count_insert AFTER INSERT ON slm_lessons
WHEN NEW.is_recovery=0 BEGIN
  INSERT INTO slm_regular_lesson_counts(level,lesson_count) VALUES(NEW.level,1)
  ON CONFLICT(level) DO UPDATE SET lesson_count=lesson_count+1;
END;
CREATE TRIGGER slm_regular_count_delete AFTER DELETE ON slm_lessons
WHEN OLD.is_recovery=0 BEGIN
  UPDATE slm_regular_lesson_counts SET lesson_count=lesson_count-1 WHERE level=OLD.level;
END;
CREATE TRIGGER slm_regular_count_move AFTER UPDATE OF level,is_recovery ON slm_lessons
BEGIN
  UPDATE slm_regular_lesson_counts SET lesson_count=lesson_count-1
    WHERE level=OLD.level AND OLD.is_recovery=0;
  INSERT INTO slm_regular_lesson_counts(level,lesson_count)
    SELECT NEW.level,1 WHERE NEW.is_recovery=0
    ON CONFLICT(level) DO UPDATE SET lesson_count=lesson_count+1;
END;
