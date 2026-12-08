export const EASTERN_TIME_ZONE = "America/New_York";

const dateTimeInputFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: EASTERN_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});
const offsetFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: EASTERN_TIME_ZONE,
  timeZoneName: "longOffset"
});

export function easternDateTimeInput(value: Date | string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = dateTimeInputFormatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

function utcOffset(instant: number) {
  const offset = offsetFormatter.formatToParts(instant).find((part) => part.type === "timeZoneName")?.value;
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(offset ?? "");
  if (!match) return 0;
  return (Number(match[2]) * 60 + Number(match[3])) * (match[1] === "-" ? -60_000 : 60_000);
}

export function parseEasternDateTime(value: string): Date | null {
  const local = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2}(?:\.\d{1,3})?)?$/.exec(value);
  if (!local) {
    if (!/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return null;
    const instant = new Date(value);
    return Number.isFinite(instant.getTime()) ? instant : null;
  }

  const wallTime = Date.parse(`${value}Z`);
  if (!Number.isFinite(wallTime)) return null;

  // The later instant in the repeated fall hour matches PostgreSQL's AT TIME ZONE.
  // A spring-forward time may have no matching instant.
  const day = 86_400_000;
  const offsets = new Set([utcOffset(wallTime - day), utcOffset(wallTime + day)]);
  const candidates = Array.from(offsets, (offset) => new Date(wallTime - offset));
  candidates.sort((first, second) => second.getTime() - first.getTime());
  return candidates.find((candidate) => easternDateTimeInput(candidate) === local[1]) ?? null;
}
