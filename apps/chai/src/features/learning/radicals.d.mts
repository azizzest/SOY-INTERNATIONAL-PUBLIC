export interface RadicalRecord {
  readonly id: string;
  readonly radical: string;
  readonly pinyin?: string;
  readonly meaning_en?: string;
  readonly meaning_ru?: string;
  readonly meaning_tg?: string;
  readonly verification_status?: string;
  readonly localization_status?: string;
}

export const RADICALS: readonly RadicalRecord[];
export function validateRadicalCatalog(records?: readonly RadicalRecord[]): readonly RadicalRecord[];
export function radicalExampleStatus(record: RadicalRecord): Readonly<{
  status: string;
  mayLabelHumanApproved: boolean;
  localizationStatus: string;
}>;
export function approvedRadicalExamples(): readonly never[];
