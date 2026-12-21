/** Audio IDs are canonical curriculum keys; BOOKVOC keys also encode their level. */
export function isCanonicalAudioWordId(value: string, level?: number): boolean {
  if (/^WORD-\d{6}$/.test(value)) return true;
  if (/^BOOKVOC-[a-f0-9]{24}$/.test(value)) return true;
  const match = /^BOOKVOC-HSK([1-4])-[a-f0-9]{12}$/.exec(value);
  return !!match && (level === undefined || Number(match[1]) === level);
}
