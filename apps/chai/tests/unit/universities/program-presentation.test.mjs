import test from "node:test";
import assert from "node:assert/strict";
import { isDistinctProgramLabel } from "../../../src/features/universities/program-presentation.mjs";

test("duplicate program type and degree labels are shown once", () => {
  assert.equal(isDistinctProgramLabel("Bachelor", "Bachelor"), false);
  assert.equal(isDistinctProgramLabel("Bachelor", " bachelor "), false);
});

test("different localized or descriptive degree labels remain visible", () => {
  assert.equal(isDistinctProgramLabel("Бакалавриат", "Bachelor"), true);
  assert.equal(isDistinctProgramLabel("Bachelor", "Undergraduate degree"), true);
  assert.equal(isDistinctProgramLabel("", "Bachelor"), true);
  assert.equal(isDistinctProgramLabel("Bachelor", ""), false);
});
