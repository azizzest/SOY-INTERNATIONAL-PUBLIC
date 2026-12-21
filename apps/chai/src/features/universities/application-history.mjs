const applicationStatusKeys = new Set(["submitted", "pending", "accepted", "rejected"]);

export function presentApplicationStatus(status, messages) {
  const value = typeof status === "string" ? status.trim() : "";
  const key = applicationStatusKeys.has(value) ? value : "unknown";
  const label = key === "unknown"
    ? value || messages.unknownStatus
    : messages[key];
  return { key, label };
}

export function formatApplicationTimestamp(value, locale) {
  if (typeof value !== "string" || !value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  try {
    const formatLocale = locale === "tg" ? "tg-TJ" : locale;
    return new Intl.DateTimeFormat(formatLocale, { dateStyle: "medium", timeStyle: "short" }).format(date);
  } catch {
    return value;
  }
}
