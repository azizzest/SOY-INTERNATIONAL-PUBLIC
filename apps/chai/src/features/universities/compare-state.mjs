export const MAX_COMPARE_PROGRAMS = 3;

export function compareRecordKey(record) {
  const program = record.program;
  const identity = program.program_ref
    ? `ref:${program.program_ref}`
    : `legacy:${program.soy_program_code || JSON.stringify([program.name, program.catalog_type, program.degree_level, program.majors, program.languages, program.duration])}`;
  return `${record.public_id}\u0000${identity}`;
}

export function toggleComparedRecord(records, record, max = MAX_COMPARE_PROGRAMS) {
  const key = compareRecordKey(record);
  const existing = records.findIndex((candidate) => compareRecordKey(candidate) === key);
  if (existing >= 0) return records.filter((_, index) => index !== existing);
  if (records.length >= max) return records;
  return [...records, record];
}
