export const auditionTimeZone = "America/New_York";
export type AuditionRosterSlot = { id: string; startsAt: string; title: string; groupId?:string };

export function auditionRosterDate(startsAt: string) {
  return new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone: auditionTimeZone }).format(new Date(startsAt));
}

export function auditionRosterSlotLabel(slot: AuditionRosterSlot) {
  const time = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: auditionTimeZone }).format(new Date(slot.startsAt));
  return `${slot.title} · ${time}`;
}

export function auditionRosterMatches(slots: AuditionRosterSlot[], date: string, slotId: string,groupId="") {
  return (!date && !slotId&&!groupId) || slots.some((slot) =>
    (!date || auditionRosterDate(slot.startsAt) === date) && (!slotId || slot.id === slotId) && (!groupId||slot.groupId===groupId));
}

export function auditionRosterFilters(slots: AuditionRosterSlot[]) {
  const sorted = [...new Map(slots.map((slot) => [slot.id, slot])).values()].sort((a,b) => a.startsAt.localeCompare(b.startsAt));
  return { slots: sorted, dates: [...new Set(sorted.map((slot) => auditionRosterDate(slot.startsAt)))] };
}
