const REQUIRED_OPERATIONS = ["assessment", "final-exam", "expiry", "progress", "sessions", "recovery", "certificate"];

export function validateStageApproval(approval, origin, productionOrigins = new Set()) {
  if (approval?.approved !== true || approval?.approved_by !== "Founder" || approval?.environment !== "staging") {
    throw new Error("explicit Founder staging approval is required");
  }
  for (const [field, label] of [
    ["founder_approval_reference", "Founder approval reference"],
    ["service_owner_approval_reference", "SOY service-owner approval reference"],
    ["main_verification_reference", "MAIN scope verification reference"],
  ]) {
    if (typeof approval[field] !== "string" || !approval[field].trim()) throw new Error(`${label} is required`);
  }
  if (approval.main_scope_verified !== true) throw new Error("MAIN must verify the staging scope before live requests");
  const expiry = typeof approval.expires_at === "string" ? Date.parse(approval.expires_at) : Number.NaN;
  if (!Number.isFinite(expiry) || expiry <= Date.now()) {
    throw new Error("staging approval must be unexpired");
  }
  if (!Array.isArray(approval.operations)) throw new Error("approved operation scope is required");
  for (const operation of REQUIRED_OPERATIONS) {
    if (!approval.operations.includes(operation)) throw new Error(`approval scope must include ${operation}`);
  }

  let parsed;
  try { parsed = new URL(origin); } catch { throw new Error("LEARNING_STAGE_ORIGIN must be a valid origin"); }
  if (parsed.protocol !== "https:") throw new Error("staging origin must use HTTPS");
  if (parsed.origin !== origin) throw new Error("LEARNING_STAGE_ORIGIN must not include a path");
  if (approval.origin !== origin) throw new Error("approval must name the exact staging origin");
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const isSoyProductionHost = host === "soyint.org" || host.endsWith(".soyint.org");
  if (productionOrigins.has(parsed.origin) || isSoyProductionHost) {
    throw new Error("SOY production origins and subdomains are forbidden");
  }
  return parsed;
}

export { REQUIRED_OPERATIONS };
