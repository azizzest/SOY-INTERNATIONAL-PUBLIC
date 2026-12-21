export function publicCurriculumPage(data, level, cursor, limit) {
  if (data?.schema_version !== 1 || data.level !== level || !Array.isArray(data.records)) return null;
  const records = data.records.slice(cursor, cursor + limit);
  return {records, next_cursor: cursor + limit < data.records.length ? cursor + limit : null};
}

export function publicCurriculumLesson(data, level, lesson) {
  if (data?.schema_version !== 1 || data.level !== level || !Array.isArray(data.records)
      || !Array.isArray(lesson?.word_ids) || lesson.word_ids.length < 9 || lesson.word_ids.length > 11) return null;
  const byId = new Map(data.records.map(record => [record.word_id, record]));
  const records = lesson.word_ids.map(id => byId.get(id));
  return records.every(Boolean) ? { records } : null;
}
