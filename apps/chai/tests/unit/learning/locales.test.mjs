import test from "node:test";
import assert from "node:assert/strict";
import { LEARNING_MESSAGE_KEYS, learningMessages, missingLearningMessageKeys } from "../../../src/features/learning/messages.ts";
import { LEARNING_RELEASE_GATES } from "../../../src/features/learning/flags.mjs";

function flatten(value, prefix = "") {
  return Object.entries(value).reduce((all, [key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof child === "string") all[path] = child;
    else Object.assign(all, flatten(child, path));
    return all;
  }, {});
}

for (const locale of ["en", "ru", "tg"]) {
  test(`learning ${locale} copy has complete nonempty keys and no missing fallback`, () => {
    const tree = flatten(learningMessages[locale]);
    assert.deepEqual(Object.keys(tree).sort(), [...LEARNING_MESSAGE_KEYS].sort());
    assert.deepEqual(missingLearningMessageKeys(locale), []);
    assert.ok(Object.values(tree).every((value) => value.trim().length > 0));
  });
}

test("learning copy includes loading, error, empty, success, disabled, and accessible states", () => {
  const keys = new Set(LEARNING_MESSAGE_KEYS);
  for (const key of [
    "common.loading", "common.loadingCurriculum", "common.adapterUnavailable", "common.error", "common.unavailable", "common.synthetic", "lessons.empty", "progress.saved",
    "page.ownershipNotice", "levels.label",
    "writing.error", "assessment.passed", "fourComponent.disabled", "listening.practiceNotice", "audio.lookup", "audio.unavailable",
    "accessibility.levelSelect", "accessibility.lessonSelect", "accessibility.writingCanvas",
    "accessibility.assessmentStatus", "accessibility.certificateList",
  ]) assert.ok(keys.has(key), `Missing learning message key: ${key}`);
});

test("practice Listening is ungraded while four-component assessment stays closed", () => {
  assert.equal(LEARNING_RELEASE_GATES.listening, true);
  assert.equal(LEARNING_RELEASE_GATES.fourComponentAssessments, false);
  assert.match(learningMessages.en.listening.practiceNotice, /ungraded practice/);
  for (const locale of ["en", "ru", "tg"]) {
    const listening = learningMessages[locale].listening.practiceNotice;
    const fourPart = learningMessages[locale].fourComponent.disabled;
    assert.ok(listening.length > 40);
    assert.ok(fourPart.length > 10);
    assert.match(fourPart, /graded|оцениван|баҳо/i);
  }
});

test("radical learner copy does not expose internal identifiers or unreviewed source terminology", () => {
  for (const locale of ["en", "ru", "tg"]) {
    assert.equal("identifier" in learningMessages[locale].radicals, false);
    assert.ok(learningMessages[locale].radicals.review.length > 10);
    assert.ok(learningMessages[locale].radicals.tajikPending.length > 10);
  }
});
