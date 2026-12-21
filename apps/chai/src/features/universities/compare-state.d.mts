import type { UniversityRecordV1 } from "./schema.mjs";
export const MAX_COMPARE_PROGRAMS: number;
export function compareRecordKey(record: UniversityRecordV1): string;
export function toggleComparedRecord(records: readonly UniversityRecordV1[], record: UniversityRecordV1, max?: number): readonly UniversityRecordV1[];
