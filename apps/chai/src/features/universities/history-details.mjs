const localized = (value, locale) => value?.[locale] || value?.[locale === "tg" ? "tj" : locale] || value?.en || value?.ru || value?.zh || "";

export function resolveApplicationDetails(application, records, locale, unknownLabel) {
  const record = records.find((candidate) => candidate.public_id === application.public_id && candidate.program.program_ref === application.program_ref);
  return {
    requestReference: application.id,
    university: record ? localized(record.university_name, locale) || application.public_id : application.public_id,
    program: record ? localized(record.program.name, locale) || application.program_ref || unknownLabel : application.program_ref || unknownLabel,
  };
}
