export const bookReportTypes = ["rehearsal", "performance", "meeting"] as const;
export const bookSections = ["overview", "directory", "resources", "schedule", "announcements", "call-sheets"] as const;
export const defaultBookSections = [...bookSections];
export const bookEditorPermissions = [
  "manage_book", "manage_schedule", "manage_calls", "manage_resources", "manage_announcements",
  "manage_reports", "publish", "manage_acknowledgments", "manage_audiences",
  "manage_access_links", "manage_templates", "export_restricted",
] as const;

export function productionDateTime(value: string | null, timeZone: string) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

export function eventDates(start: string, pattern: "once" | "daily" | "weekly", count: number) {
  const day = new Date(`${start}T12:00:00Z`);
  const spacing = pattern === "weekly" ? 7 : 1;
  return Array.from({ length: pattern === "once" ? 1 : count }, (_, index) => {
    const date = new Date(day);
    date.setUTCDate(date.getUTCDate() + index * spacing);
    return date.toISOString().slice(0, 10);
  });
}

export function primaryCalls<T extends { calendar_item_id: string; target_type: string; call_at: string; id: string }>(calls: T[]): T[] {
  const byEvent = new Map<string, T>();
  for (const call of calls) {
    const prior = byEvent.get(call.calendar_item_id);
    const individual = call.target_type === "person";
    const priorIndividual = prior?.target_type === "person";
    if (!prior || (individual && !priorIndividual) ||
      (individual === priorIndividual && (call.call_at < prior.call_at || (call.call_at === prior.call_at && call.id < prior.id)))) {
      byEvent.set(call.calendar_item_id, call);
    }
  }
  return [...byEvent.values()].sort((a, b) => a.call_at.localeCompare(b.call_at));
}
