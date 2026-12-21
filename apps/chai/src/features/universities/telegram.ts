/** Telegram remains deliberately unavailable until isolated credentials and approval exist. */
export const telegramUniversityIntegration = Object.freeze({ enabled: false as const });

export function requireTelegramAuthorization(): never {
  throw new Error("University Telegram integration is disabled pending authorized credentials.");
}
