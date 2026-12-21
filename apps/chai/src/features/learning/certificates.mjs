/** Certificate status and eligibility come only from the authoritative Worker. */
export async function loadCourseCertificates(api) {
  if (typeof api?.getCourseCertificates !== "function") {
    throw new TypeError("A Worker-backed certificate adapter is required.");
  }
  return api.getCourseCertificates();
}

export async function loadCertificationRequirements(api) {
  if (typeof api?.getCertificationRequirements !== "function") {
    throw new TypeError("A Worker-backed certification-requirements adapter is required.");
  }
  return api.getCertificationRequirements();
}

export async function loadSlmCertificates(api) {
  if (typeof api?.getSlmCertificates !== "function") {
    throw new TypeError("A Worker-backed SLM certificate adapter is required.");
  }
  return api.getSlmCertificates();
}

export function certificatePresentation(serverCertificate) {
  if (!serverCertificate || typeof serverCertificate !== "object") {
    throw new TypeError("A server-issued certificate record is required.");
  }
  return Object.freeze({
    ...serverCertificate,
    canIssue: false,
    canRecalculate: false,
  });
}
