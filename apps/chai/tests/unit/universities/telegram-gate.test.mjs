import test from "node:test";
import assert from "node:assert/strict";
import { UNIVERSITY_TELEGRAM_INTEGRATION_ENABLED } from "../../../src/features/universities/api.ts";

test("Telegram university integration is disabled until credentials and approval exist", () => {
  assert.equal(UNIVERSITY_TELEGRAM_INTEGRATION_ENABLED, false);
});
