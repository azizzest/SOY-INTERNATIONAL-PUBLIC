const normalize = (value) => typeof value === "string" ? value.trim().toLocaleLowerCase() : "";

export function isDistinctProgramLabel(primary, secondary) {
  const candidate = normalize(secondary);
  return Boolean(candidate) && normalize(primary) !== candidate;
}
