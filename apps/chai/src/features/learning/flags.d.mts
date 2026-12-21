export const LEARNING_RELEASE_GATES: Readonly<{
  listening: boolean;
  fourComponentAssessments: boolean;
}>;

export function isListeningAvailable(): boolean;
export function isFourComponentAssessmentAvailable(): boolean;
