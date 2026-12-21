import assert from "node:assert/strict";
import test from "node:test";
import { formatApplicationTimestamp, presentApplicationStatus } from "../../../src/features/universities/application-history.mjs";

const labels = { submitted: "Submitted", pending: "Pending", accepted: "Accepted", rejected: "Rejected", unknownStatus: "Status unavailable" };

test("application history maps only known server statuses and preserves unknown values", () => {
  assert.deepEqual(presentApplicationStatus("pending", labels), { key: "pending", label: "Pending" });
  assert.deepEqual(presentApplicationStatus("custom_review", labels), { key: "unknown", label: "custom_review" });
  assert.deepEqual(presentApplicationStatus("", labels), { key: "unknown", label: "Status unavailable" });
});

test("application history formats returned timestamps in the selected locale", () => {
  for (const locale of ["en", "ru", "tg"]) {
    const formatted = formatApplicationTimestamp("2027-09-01T12:30:00Z", locale);
    assert.match(formatted, /2027/);
    assert.notEqual(formatted, "2027-09-01T12:30:00Z");
  }
});

test("application history keeps malformed timestamp text visible instead of inventing a date", () => {
  assert.equal(formatApplicationTimestamp("date unavailable", "en"), "date unavailable");
  assert.equal(formatApplicationTimestamp("", "en"), "");
});
