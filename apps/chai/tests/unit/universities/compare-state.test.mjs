import test from "node:test";
import assert from "node:assert/strict";
import { MAX_COMPARE_PROGRAMS, compareRecordKey, toggleComparedRecord } from "../../../src/features/universities/compare-state.mjs";

const record = (public_id, program_ref, extra = {}) => ({ public_id, program: { program_ref }, ...extra });

test("comparison selection is ephemeral, keyed by stable public IDs, removable, and capped", () => {
  const first = record("SOY-CN-1", "program-1");
  const second = record("SOY-CN-2", "program-2");
  const third = record("SOY-CN-3", "program-3");
  const fourth = record("SOY-CN-4", "program-4");
  let selected = [];
  selected = toggleComparedRecord(selected, first);
  selected = toggleComparedRecord(selected, second);
  selected = toggleComparedRecord(selected, third);
  assert.equal(selected.length, MAX_COMPARE_PROGRAMS);
  assert.deepEqual(toggleComparedRecord(selected, first), [second, third]);
  assert.equal(toggleComparedRecord(selected, fourth), selected);
  assert.equal(compareRecordKey(first), ["SOY-CN-1", "ref:program-1"].join("\u0000"));
});

test("comparison toggling does not collapse distinct programs at one university", () => {
  const one = record("SOY-CN-1", "program-1");
  const two = record("SOY-CN-1", "program-2");
  assert.notEqual(compareRecordKey(one), compareRecordKey(two));
  assert.deepEqual(toggleComparedRecord([one], two), [one, two]);
});

test("legacy display-only records can be compared without inventing a server program reference", () => {
  const one = { public_id: "SOY-CN-1", program: { program_ref: null, soy_program_code: "SOY-PROGRAM-A", name: { en: "Biology" } } };
  const two = { public_id: "SOY-CN-1", program: { program_ref: null, soy_program_code: "SOY-PROGRAM-B", name: { en: "Chemistry" } } };
  assert.notEqual(compareRecordKey(one), compareRecordKey(two));
  assert.deepEqual(toggleComparedRecord([one], two), [one, two]);
  assert.equal(one.program.program_ref, null);
});
