export const MAX_WRITING_CELLS = 64;

/** Public question payloads may omit a cell hint, but supplied hints must be bounded integers. */
export function isValidWritingCellCount(value: unknown): boolean {
  return value === undefined || (Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= MAX_WRITING_CELLS);
}

/** Keep the SVG allocation bounded even if a caller bypasses the response decoder. */
export function normalizeWritingCellCount(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) return 1;
  return Math.min(value, MAX_WRITING_CELLS);
}
