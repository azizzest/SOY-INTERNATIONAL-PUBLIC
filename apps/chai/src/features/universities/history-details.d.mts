import type { UniversityApplicationV1, UniversityRecordV1 } from "./schema.mjs";
export function resolveApplicationDetails(application: UniversityApplicationV1, records: readonly UniversityRecordV1[], locale: string, unknownLabel: string): {
  requestReference: string;
  university: string;
  program: string;
};
