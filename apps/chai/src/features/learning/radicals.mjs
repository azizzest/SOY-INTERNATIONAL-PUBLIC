export const KANGXI_RADICAL_COUNT = 214;
import radicals from "./data/radicals.json" with { type: "json" };

export const RADICALS = Object.freeze(radicals.map((record) => Object.freeze(record)));

/** Validate the sanitized, source-derived snapshot without re-keying records. */
export function validateRadicalCatalog(records = RADICALS) {
  if (!Array.isArray(records) || records.length !== KANGXI_RADICAL_COUNT) {
    throw new RangeError(`The approved radical source must contain ${KANGXI_RADICAL_COUNT} records.`);
  }
  const ids = new Set();
  for (const record of records) {
    if (!record || typeof record.id !== "string" || !record.id) {
      throw new TypeError("Every radical record must preserve its canonical id.");
    }
    if (ids.has(record.id)) throw new TypeError(`Duplicate radical id: ${record.id}`);
    ids.add(record.id);
  }
  return records;
}

export function radicalExampleStatus(record) {
  const status = record?.verification_status ?? "unverified";
  return Object.freeze({
    status: status ?? "unavailable",
    mayLabelHumanApproved: status === "HUMAN_APPROVED",
    localizationStatus: record?.localization_status ?? "unavailable",
  });
}

/** Candidate examples were intentionally omitted from the sanitized catalog. */
export function approvedRadicalExamples() {
  return Object.freeze([]);
}
