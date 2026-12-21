-- Bound handwriting receipt and eligibility lookups to the learner/session/word.
CREATE INDEX slm_writing_receipt_lookup_idx
  ON slm_writing_attempts(user_id,session_id,word_id,created_at);
