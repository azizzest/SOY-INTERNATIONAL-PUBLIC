import test from "node:test";
import assert from "node:assert/strict";
import { REQUIRED_OPERATIONS, validateStageApproval } from "./staging-approval.mjs";

function approval(overrides = {}) {
  return {
    approved: true,
    approved_by: "Founder",
    environment: "staging",
    origin: "https://staging-285b7c1d.example.test",
    founder_approval_reference: "founder-record-1",
    service_owner_approval_reference: "soy-owner-record-1",
    main_scope_verified: true,
    main_verification_reference: "main-review-1",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    operations: [...REQUIRED_OPERATIONS],
    ...overrides,
  };
}

test("staging approval requires Founder, SOY owner, MAIN verification, expiry and all exact operations", () => {
  const approved = approval();
  assert.equal(validateStageApproval(approved, approved.origin).origin, approved.origin);
  assert.throws(() => validateStageApproval(approval({ service_owner_approval_reference: " " }), approved.origin), /service-owner approval reference/);
  assert.throws(() => validateStageApproval(approval({ main_scope_verified: false }), approved.origin), /MAIN must verify/);
  assert.throws(() => validateStageApproval(approval({ main_verification_reference: "" }), approved.origin), /MAIN scope verification/);
  assert.throws(() => validateStageApproval(approval({ expires_at: new Date(Date.now() - 1).toISOString() }), approved.origin), /unexpired/);
  assert.throws(() => validateStageApproval(approval({ expires_at: "not-a-date" }), approved.origin), /unexpired/);
  assert.throws(() => validateStageApproval(approval({ expires_at: "" }), approved.origin), /unexpired/);
  assert.throws(() => validateStageApproval(approval({ operations: ["assessment"] }), approved.origin), /final-exam/);
});

test("staging origin guard rejects SOY production apex, subdomains, configured production and unsafe origins", () => {
  for (const origin of ["https://soyint.org", "https://soyint.org.", "https://www.soyint.org", "https://preview.soyint.org"]) {
    assert.throws(() => validateStageApproval(approval({ origin }), origin), /production origins/);
  }
  assert.throws(() => validateStageApproval(approval(), "https://staging-285b7c1d.example.test/path"), /must not include a path/);
  assert.throws(() => validateStageApproval(approval({ origin: "http://staging-e5cb2d91.example.test" }), "http://staging-e5cb2d91.example.test"), /HTTPS/);
  assert.throws(() => validateStageApproval(approval(), "https://staging-a7f3b8c9.example.test"), /exact staging origin/);
  assert.throws(() => validateStageApproval(approval(), approval().origin, new Set([approval().origin])), /production origins/);
});
