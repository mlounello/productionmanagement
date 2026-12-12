// Expands the production schedule entered under Schedule & Conflicts (weekly
// rehearsal windows, dated tech/dress/performance calls, blocked dates) into
// concrete days. Read-only: nothing here writes to those tables.

export type ScheduleWindow = {
  id: string;
  label: string;
  recurrence_type: "weekly" | "date";
  day_of_week: number | null;
  event_date: string | null;
  starts_at: string;
  ends_at: string;
  active?: boolean;
  schedule_category?: string | null;
  location?: string | null;
  applies_to?: string | null;
};

export type ScheduleCalendar = { starts_on: string; ends_on: string; excluded_dates?: string[] | null } | null;

export type ScheduleOccurrence = {
  key: string;
  date: string;
  start: string;
  end: string;
  title: string;
  category: string;
  location: string;
  appliesTo: string;
};

const hhmm = (value: string) => value.slice(0, 5);

export function scheduleOccurrences(windows: ScheduleWindow[], calendar: ScheduleCalendar): ScheduleOccurrence[] {
  const result: ScheduleOccurrence[] = [];
  const make = (window: ScheduleWindow, date: string): ScheduleOccurrence => ({
    key: `${window.id}:${date}`, date, start: hhmm(window.starts_at), end: hhmm(window.ends_at),
    title: window.label, category: window.schedule_category ?? "rehearsal",
    location: window.location ?? "", appliesTo: window.applies_to ?? "cast",
  });
  const active = windows.filter(window => window.active !== false);
  for (const window of active) if (window.recurrence_type === "date" && window.event_date) result.push(make(window, window.event_date));
  if (calendar?.starts_on && calendar.ends_on) {
    const excluded = new Set(calendar.excluded_dates ?? []);
    const cursor = new Date(`${calendar.starts_on}T12:00:00Z`);
    const end = new Date(`${calendar.ends_on}T12:00:00Z`);
    for (; cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      const date = cursor.toISOString().slice(0, 10);
      if (excluded.has(date)) continue;
      for (const window of active) {
        if (window.recurrence_type === "weekly" && window.day_of_week === cursor.getUTCDay()) result.push(make(window, date));
      }
    }
  }
  return result.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

// An occurrence already has calls when a Book event starts the same local day
// at the same local time.
export function occurrenceHasEvent(occurrence: ScheduleOccurrence, localStarts: string[]) {
  return localStarts.some(value => value.slice(0, 16) === `${occurrence.date}T${occurrence.start}`);
}
