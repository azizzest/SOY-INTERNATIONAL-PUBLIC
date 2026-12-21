/**
 * Listening is ungraded practice only and still requires the authenticated
 * AudioPort plus an approved server manifest. Four-component assessments
 * remain independently closed until pronunciation is verified for grading.
 */
export const LEARNING_RELEASE_GATES = Object.freeze({
  listening: true,
  fourComponentAssessments: false,
});

export function isListeningAvailable() {
  return LEARNING_RELEASE_GATES.listening;
}

export function isFourComponentAssessmentAvailable() {
  return (
    LEARNING_RELEASE_GATES.fourComponentAssessments &&
    isListeningAvailable()
  );
}
