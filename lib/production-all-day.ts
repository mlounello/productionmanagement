// An all-day event is stored as 12:00 AM to 11:59 PM in the production's time zone (no database change needed).
export const ALL_DAY_START = "00:00";
export const ALL_DAY_END = "23:59";

function localClock(iso: string, zone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  return `${part("hour")}:${part("minute")}`;
}
export function isAllDay(startsAt: string | null | undefined, endsAt: string | null | undefined, zone: string) {
  if (!startsAt || !endsAt) return false;
  return localClock(startsAt, zone) === ALL_DAY_START && localClock(endsAt, zone) === ALL_DAY_END;
}
/** Local calendar date (YYYY-MM-DD) of an instant in the given zone. */
export function localDate(iso: string, zone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}
/** The day after a YYYY-MM-DD date (calendar feeds end all-day events on the next day). */
export function nextDay(date: string) {
  const next = new Date(`${date}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}
