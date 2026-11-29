"use client";

import { auditionRosterDate, auditionRosterFilters, auditionRosterSlotLabel, type AuditionRosterSlot } from "@/lib/audition-roster";

export function AuditionRosterFilters({ slots, date, slotId, setDate, setSlotId, eventName }: {
  slots: AuditionRosterSlot[];
  date: string;
  slotId: string;
  setDate: (date: string) => void;
  setSlotId: (slotId: string) => void;
  eventName: "Audition" | "Callback";
}) {
  const filters = auditionRosterFilters(slots);
  return <>
    <label className="field"><span>{eventName} date (Eastern)</span><select value={date} onChange={(event) => { setDate(event.target.value); setSlotId(""); }}>
      <option value="">All dates</option>{filters.dates.map((day) => <option key={day}>{day}</option>)}
    </select></label>
    <label className="field"><span>{eventName} slot</span><select value={slotId} onChange={(event) => setSlotId(event.target.value)}>
      <option value="">All slots</option>{filters.slots.filter((slot) => !date || auditionRosterDate(slot.startsAt) === date).map((slot) =>
        <option key={slot.id} value={slot.id}>{auditionRosterSlotLabel(slot)}</option>)}
    </select></label>
  </>;
}
