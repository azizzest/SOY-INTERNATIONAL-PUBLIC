import { assertLearningApi } from "./contracts.mjs";
import { assertFourComponentAssessmentDisabled } from "./assessment.mjs";

/** Thin domain facade. SOY remains authoritative for state, eligibility, and outcomes. */
export function createLearningService(learningApi) {
  const api = assertLearningApi(learningApi);
  return Object.freeze({
    getCurriculumWords: (...args) => api.getCurriculumWords(...args),
    getLessonWords: (...args) => api.getLessonWords(...args),
    getProgress: (...args) => api.getProgress(...args),
    getProgressPage: typeof api.getProgressPage === "function" ? (...args) => api.getProgressPage(...args) : undefined,
    getProgressSummary: typeof api.getProgressSummary === "function" ? (...args) => api.getProgressSummary(...args) : undefined,
    saveProgress: (...args) => api.saveProgress(...args),
    getSession: (...args) => api.getSession(...args),
    saveSession: (...args) => api.saveSession(...args),
    getRetention: (...args) => api.getRetention(...args),
    getRecovery: (...args) => api.getRecovery(...args),
    assignRecovery: (...args) => api.assignRecovery(...args),
    getRecoveryAssignment: (...args) => api.getRecoveryAssignment(...args),
    getWritingPractice: (...args) => api.getWritingPractice(...args),
    createWritingPractice: (...args) => api.createWritingPractice(...args),
    submitWritingAttempt: (...args) => api.submitWritingAttempt(...args),
    startAssessment(input, ...args) {
      if (input?.version === 2 || input?.assessment_version === 2 || input?.kind === "four_component") {
        return assertFourComponentAssessmentDisabled();
      }
      if (input?.version !== undefined || input?.assessment_version !== undefined) {
        throw new TypeError("Assessment version is selected by the verified Worker route, not the client.");
      }
      return api.startAssessment(input, ...args);
    },
    getAssessment: (...args) => api.getAssessment(...args),
    saveAssessment: (...args) => api.saveAssessment(...args),
    submitAssessment: (...args) => api.submitAssessment(...args),
    startFinalExam: (...args) => api.startFinalExam(...args),
    getFinalExam: (...args) => api.getFinalExam(...args),
    saveFinalExamAnswer: (...args) => api.saveFinalExamAnswer(...args),
    submitFinalExam: (...args) => api.submitFinalExam(...args),
    getCourseCertificates: (...args) => api.getCourseCertificates(...args),
    getCourseCertificate: (...args) => api.getCourseCertificate(...args),
    getCertificationRequirements: (...args) => api.getCertificationRequirements(...args),
    getSlmCertificates: (...args) => api.getSlmCertificates(...args),
    getSlmCertificate: (...args) => api.getSlmCertificate(...args),
    issueSlmCertificate: (...args) => api.issueSlmCertificate(...args),
  });
}
