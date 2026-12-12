"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { conflictsForTargets, type ConflictPerson } from "@/lib/production-call-targets";

// Live warning for a one-off event: while the form is filled in, list people in the
// chosen groups who reported being unavailable on the chosen date. It only warns.
type Props = {
  peopleByDate: Record<string, ConflictPerson[]>;
  audiences: { id: string; name: string; roleGroups: string[]; departments: string[] }[];
};

export function OneOffConflictCheck({ peopleByDate, audiences }: Props) {
  const anchor = useRef<HTMLDivElement>(null);
  const [date, setDate] = useState("");
  const [audienceIds, setAudienceIds] = useState<string[]>([]);
  const [allDay, setAllDay] = useState(false);

  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) return;
    const read = () => {
      setDate((form.elements.namedItem("date") as HTMLInputElement | null)?.value ?? "");
      setAllDay(Boolean((form.elements.namedItem("allDay") as HTMLInputElement | null)?.checked));
      setAudienceIds([...form.querySelectorAll<HTMLInputElement>('input[name="audienceId"]:checked')].map(input => input.value));
    };
    read();
    form.addEventListener("input", read);
    form.addEventListener("change", read);
    return () => { form.removeEventListener("input", read); form.removeEventListener("change", read); };
  }, []);

  const result = useMemo(() => {
    const chosen = audiences.filter(audience => audienceIds.includes(audience.id));
    const targets = chosen.flatMap(audience => [
      ...audience.roleGroups.map(group => `role_group:${group}`),
      ...audience.departments.map(department => `department:${department}`),
    ]);
    const people = peopleByDate[date] ?? [];
    return { targets, chosen, hasDay: date in peopleByDate, affected: targets.length ? conflictsForTargets(people, targets).affected : [] };
  }, [audiences, audienceIds, date, peopleByDate]);

  return <div ref={anchor} className="panel" aria-live="polite">
    <strong>Conflict check</strong>
    {!date ? <p className="muted">Pick a date and the groups who should see this event to check reported conflicts.</p> :
      !audienceIds.length ? <p className="muted">Tick who can see this event to check reported conflicts.</p> :
      !result.hasDay ? <p className="muted">No one has reported availability for this date, because it isn’t on your production schedule. Reported conflicts can’t be checked.</p> :
      !result.targets.length ? <p className="muted">The groups you ticked are not tied to specific roles or departments, so they can’t be checked here.</p> :
      result.affected.length ? <><p>{result.affected.length} {result.affected.length === 1 ? "person has" : "people have"} reported a conflict on this date{allDay ? "" : " (the exact time is not compared)"}.</p>
        <ul>{result.affected.map(person => <li key={person.id}>{person.name} — {person.status === "unavailable" ? "unavailable" : "partly available"}{person.detail ? `: ${person.detail}` : ""}</li>)}</ul>
        <p className="muted">This is a warning only. You can still save the event.</p></> :
      <p>No reported conflicts for the groups you ticked on this date.</p>}
  </div>;
}
