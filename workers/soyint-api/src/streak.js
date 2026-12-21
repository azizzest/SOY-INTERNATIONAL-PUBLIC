const DAY = 86400000;
export function validTimezone(value) {
  if (typeof value !== 'string' || value.length > 64 || !/^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(value)) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; } catch { return false; }
}
export function calendarDay(timestampSeconds, timezone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(timestampSeconds * 1000));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
export function streakSummary(timestamps, timezone = 'UTC', nowSeconds = Math.floor(Date.now() / 1000)) {
  const zone = validTimezone(timezone) ? timezone : 'UTC';
  const dayNumbers = [...new Set(timestamps.filter(Number.isFinite).map(time => Date.parse(`${calendarDay(time, zone)}T00:00:00Z`) / DAY))].sort((a, b) => a - b);
  let longest = 0, run = 0;
  for (let i = 0; i < dayNumbers.length; i++) { run = i && dayNumbers[i] === dayNumbers[i - 1] + 1 ? run + 1 : 1; longest = Math.max(longest, run); }
  const today = Date.parse(`${calendarDay(nowSeconds, zone)}T00:00:00Z`) / DAY;
  let current = 0;
  const last = dayNumbers.at(-1);
  if (last === today || last === today - 1) {
    for (let i = dayNumbers.length - 1; i >= 0; i--) {
      if (dayNumbers[i] !== last - current) break;
      current++;
    }
  }
  return { current, longest, timezone: zone, last_day: last === undefined ? null : new Date(last * DAY).toISOString().slice(0, 10) };
}
export async function learnerStreak(db, userId, nowSeconds = Math.floor(Date.now() / 1000)) {
  const preference = await db.prepare('SELECT timezone FROM learner_preferences WHERE user_id=?').bind(userId).first();
  const timezone = validTimezone(preference?.timezone) ? preference.timezone : 'UTC';
  const rows = await db.prepare('SELECT occurred_at FROM learning_activity WHERE user_id=? ORDER BY occurred_at DESC').bind(userId).all();
  return streakSummary((rows.results || []).map(row => Number(row.occurred_at)), timezone, nowSeconds);
}
