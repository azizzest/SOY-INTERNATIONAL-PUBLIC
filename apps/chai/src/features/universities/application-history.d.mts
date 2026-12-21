export type ApplicationStatusKey = "submitted" | "pending" | "accepted" | "rejected" | "unknown";
export interface ApplicationStatusMessages {
  readonly submitted: string;
  readonly pending: string;
  readonly accepted: string;
  readonly rejected: string;
  readonly unknownStatus: string;
}
export function presentApplicationStatus(status: string, messages: ApplicationStatusMessages): { key: ApplicationStatusKey; label: string };
export function formatApplicationTimestamp(value: string, locale: string): string;
