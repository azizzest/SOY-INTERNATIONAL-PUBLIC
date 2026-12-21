-- Lazily initialized per learner and level. Existing progress is never rewritten.
CREATE TABLE slm_progress_counts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 4),
  record_count INTEGER NOT NULL CHECK(record_count >= 0),
  PRIMARY KEY(user_id,level)
);
CREATE TRIGGER slm_progress_count_insert AFTER INSERT ON slm_vocabulary_progress
BEGIN
  UPDATE slm_progress_counts SET record_count=record_count+1 WHERE user_id=NEW.user_id AND level=NEW.level;
END;
CREATE TRIGGER slm_progress_count_delete AFTER DELETE ON slm_vocabulary_progress
BEGIN
  UPDATE slm_progress_counts SET record_count=record_count-1 WHERE user_id=OLD.user_id AND level=OLD.level;
END;
CREATE TRIGGER slm_progress_count_move AFTER UPDATE OF user_id,level ON slm_vocabulary_progress
WHEN OLD.user_id!=NEW.user_id OR OLD.level!=NEW.level
BEGIN
  UPDATE slm_progress_counts SET record_count=record_count-1 WHERE user_id=OLD.user_id AND level=OLD.level;
  UPDATE slm_progress_counts SET record_count=record_count+1 WHERE user_id=NEW.user_id AND level=NEW.level;
END;
