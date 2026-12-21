// Initialize once inside the same D1 batch as the read. Later calls use the cached count.
export async function learnerProgressCount(db, userId, level) {
  const results = await db.batch([
    db.prepare(`INSERT OR IGNORE INTO slm_progress_counts(user_id,level,record_count)
      SELECT ?,?,(SELECT COUNT(*) FROM slm_vocabulary_progress WHERE user_id=? AND level=?)
      WHERE NOT EXISTS(SELECT 1 FROM slm_progress_counts WHERE user_id=? AND level=?)`)
      .bind(userId,level,userId,level,userId,level),
    db.prepare('SELECT record_count FROM slm_progress_counts WHERE user_id=? AND level=?').bind(userId,level)
  ]);
  return Number(results[1]?.results?.[0]?.record_count ?? 0);
}
