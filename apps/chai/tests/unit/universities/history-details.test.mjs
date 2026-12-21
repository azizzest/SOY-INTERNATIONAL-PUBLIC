import test from "node:test";
import assert from "node:assert/strict";
import { resolveApplicationDetails } from "../../../src/features/universities/history-details.mjs";

const application = { id: "request-current-user-01", public_id: "SOY-CN-1", program_ref: "program-1" };
const record = { public_id: "SOY-CN-1", university_name: { en: "Verified University", ru: "Проверенный университет" }, program: { program_ref: "program-1", name: { en: "Verified Program", tj: "Барномаи тасдиқшуда" } } };

test("history details resolve localized names only from a matching verified catalog record", () => {
  assert.deepEqual(resolveApplicationDetails(application, [record], "en", "Unknown"), {
    requestReference: application.id, university: "Verified University", program: "Verified Program",
  });
  assert.deepEqual(resolveApplicationDetails(application, [record], "tg", "Unknown"), {
    requestReference: application.id, university: "Verified University", program: "Барномаи тасдиқшуда",
  });
});

test("history details fall back to applicant-safe public references without a catalog match", () => {
  assert.deepEqual(resolveApplicationDetails(application, [], "en", "Unknown"), {
    requestReference: application.id, university: "SOY-CN-1", program: "program-1",
  });
  assert.equal(resolveApplicationDetails({ ...application, program_ref: null }, [], "en", "Unknown").program, "Unknown");
});
