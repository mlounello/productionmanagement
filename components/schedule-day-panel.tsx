"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ProductionBookCalendar } from "@/components/production-book-calendar";
import { conflictsForTargets, type ConflictPerson } from "@/lib/production-call-targets";

type Tone = "green" | "gold" | "red" | "none";
export type DayCall = { id: string; who: string; start: string; end: string; notes: string };
export type PanelDay = {
  id: string; eventId: string | null; windowId: string | null; date: string; title: string; start: string; end: string;
  tone?: Tone; status?: string; canceled?: boolean; draft?: boolean; visibleTo?: string; people: ConflictPerson[]; calls: DayCall[]; noConflictData?: boolean;
};
type Choices = {
  roleGroups: string[]; departments: string[]; audiences: Array<{ id: string; name: string }>;
  roles: Array<{ id: string; name: string }>; people: Array<{ id: string; name: string }>;
};
type Action = (data: FormData) => void | Promise<void>;

const groupLabel = (key: string) => key.replaceAll("_", " ").replace(/^./, letter => letter.toUpperCase());

export function ScheduleWorkspace({ days, choices, zone, projectId, openDay, actions }: {
  days: PanelDay[]; choices: Choices; zone: string; projectId: string; openDay?: string;
  actions: { save: Action; update: Action; remove: Action; deleteDraft: Action; publish: Action };
}) {
  const [selected, setSelected] = useState<string | null>(openDay ?? null);
  useEffect(() => {
    const open = (event: Event) => setSelected((event as CustomEvent<string>).detail);
    window.addEventListener("open-schedule-day", open);
    return () => window.removeEventListener("open-schedule-day", open);
  }, []);
  const day = days.find(item => item.id === selected) ?? null;
  const oneOffHref = (date?: string) => `/projects/${projectId}/production-book/operations?tab=schedule${date ? `&newDate=${date}` : ""}#one-off`;
  return <>
    <p className="top-actions"><a className="button secondary" href={oneOffHref()}>Add a one-off event</a>
      <span className="muted">For meetings, deadlines and other events without calls. You can also click an empty day.</span></p>
    <ProductionBookCalendar zone={zone} onDateClick={date => { if (!days.some(item => item.date === date)) window.location.assign(oneOffHref(date)); }}
      events={days.filter(item => item.eventId).map(item => ({ id: item.id, title: item.title, start: `${item.date}T${item.start}`, end: `${item.date}T${item.end}`,
        canceled: Boolean(item.canceled), tone: item.tone, status: item.status }))}
      planned={days.filter(item => !item.eventId).map(item => ({ id: item.id, title: item.title, start: `${item.date}T${item.start}`, end: `${item.date}T${item.end}`,
        tone: item.tone ?? "none", status: item.status ?? "No availability answers yet" }))}
      onSelect={id => setSelected(id)}/>
    {day && <DayPanel key={day.id} day={day} choices={choices} projectId={projectId} actions={actions} onClose={() => setSelected(null)}/>}
  </>;
}

export function OpenDayButton({ id, children }: { id: string; children: React.ReactNode }) {
  return <button className="button secondary" type="button"
    onClick={() => window.dispatchEvent(new CustomEvent("open-schedule-day", { detail: id }))}>{children}</button>;
}

function DayPanel({ day, choices, projectId, actions, onClose }: {
  day: PanelDay; choices: Choices; projectId: string; actions: { save: Action; update: Action; remove: Action; deleteDraft: Action; publish: Action }; onClose: () => void;
}) {
  const [targets, setTargets] = useState<string[]>([]);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const toggle = (value: string) => setTargets(current => current.includes(value) ? current.filter(item => item !== value)
    : value === "production" ? ["production"] : [...current.filter(item => item !== "production"), value]);
  const check = useMemo(() => conflictsForTargets(day.people, targets), [day.people, targets]);
  const everyone = targets.includes("production");
  const box = (value: string, label: string) => <label className="checkline" key={value}>
    <input type="checkbox" name="target" value={value} checked={targets.includes(value)} disabled={everyone && value !== "production"} onChange={() => toggle(value)}/>{label}</label>;
  return <div className="day-panel-backdrop" onClick={onClose}>
    <aside className="day-panel" role="dialog" aria-modal="true" aria-labelledby="day-panel-title" tabIndex={-1} ref={ref} onClick={event => event.stopPropagation()}>
      <header className="day-panel-header">
        <div><p className="eyebrow">{day.date}</p><h2 id="day-panel-title">{day.title}</h2>
          <p className="muted">{day.start}–{day.end}{day.status ? ` · ${day.status}` : ""}</p></div>
        <button className="button secondary" type="button" onClick={onClose}>Close</button>
      </header>
      {day.eventId ? <section>
        <h3>Calls for this day</h3>
        {!day.calls.length ? <p className="empty-state">No one is called yet. Add the first call below.</p> :
          <ul className="compact-list">{day.calls.map(call => <li className="day-call" key={call.id}>
            <details>
              <summary><strong>{call.who}</strong><span>{call.start}–{call.end}{call.notes ? ` · ${call.notes}` : ""}</span></summary>
              <form action={actions.update} className="stacked-form">
                <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="eventId" value={day.eventId ?? ""}/><input type="hidden" name="callId" value={call.id}/>
                <div className="form-row">
                  <label className="field"><span>Starts</span><input required type="time" name="start" defaultValue={call.start}/></label>
                  <label className="field"><span>Ends</span><input required type="time" name="end" defaultValue={call.end}/></label>
                </div>
                <label className="field"><span>Note (optional)</span><input name="notes" maxLength={1000} defaultValue={call.notes}/></label>
                <button className="secondary" type="submit">Save changes</button>
              </form>
              <form action={actions.remove}>
                <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="eventId" value={day.eventId ?? ""}/><input type="hidden" name="callId" value={call.id}/>
                <button className="compact secondary" type="submit" aria-label={`Remove call for ${call.who}`}>Remove this call</button>
              </form>
            </details>
          </li>)}</ul>}
        {day.draft && <form action={actions.publish} className="day-publish">
          <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="eventId" value={day.eventId ?? ""}/>
          <h3>Publish</h3>
          <p className="muted">This day is a draft, so participants can’t see it. Publishing shows it, with its calls, to {day.visibleTo ?? "everyone with the Book"}. Nothing is emailed.</p>
          {!day.calls.length && <p className="setup-warning">No one is called yet, so nobody will see a call time.</p>}
          {day.people.length > 0 && <label className="checkline"><input type="checkbox" name="acknowledgeConflicts"/>I have reviewed any reported conflicts.</label>}
          <button type="submit">Publish this day</button></form>}
        {day.draft && <form action={actions.deleteDraft} className="day-delete"
          onSubmit={event => { if (!window.confirm("Delete this draft event and any calls on it? It was never published. Your production schedule is not changed.")) event.preventDefault(); }}>
          <input type="hidden" name="projectId" value={projectId}/><input type="hidden" name="eventId" value={day.eventId ?? ""}/>
          <button className="secondary" type="submit">Delete this draft event</button>
          <p className="muted">Removes this day’s event and its calls. The day stays on your production schedule.</p></form>}
      </section> : <p className="muted">This day is on your production schedule. Adding the first call creates it as a draft. Nothing is shown to anyone until you publish it.</p>}
      <form action={actions.save} className="stacked-form day-panel-form">
        <h3>Add a call</h3>
        <input type="hidden" name="projectId" value={projectId}/>
        {day.eventId ? <input type="hidden" name="eventId" value={day.eventId}/> : <><input type="hidden" name="windowId" value={day.windowId ?? ""}/><input type="hidden" name="date" value={day.date}/></>}
        <fieldset className="call-targets">
          <legend>Who is called? <span className="muted">Choose as many as you need.</span></legend>
          {box("production", "Everyone in the production")}
          <p className="muted call-targets-label">By group</p>
          <div className="call-targets-grid">{choices.roleGroups.map(group => box(`role_group:${group}`, groupLabel(group)))}</div>
          {choices.departments.length > 0 && <><p className="muted call-targets-label">By department</p>
            <div className="call-targets-grid">{choices.departments.map(item => box(`department:${item}`, item))}</div></>}
          {choices.audiences.length > 0 && <details><summary>Participant-access groups ({choices.audiences.length})</summary>
            <div className="call-targets-grid">{choices.audiences.map(item => box(`audience:${item.id}`, item.name))}</div></details>}
          {choices.roles.length > 0 && <details><summary>Specific roles ({choices.roles.length})</summary>
            <div className="call-targets-grid">{choices.roles.map(item => box(`role:${item.id}`, item.name))}</div></details>}
          {choices.people.length > 0 && <details><summary>Specific people ({choices.people.length})</summary>
            <div className="call-targets-grid">{choices.people.map(item => box(`person:${item.id}`, item.name))}</div></details>}
        </fieldset>
        <div className="form-row">
          <label className="field"><span>Call starts</span><input required type="time" name="start" defaultValue={day.start}/></label>
          <label className="field"><span>Call ends</span><input required type="time" name="end" defaultValue={day.end}/></label>
        </div>
        <label className="field"><span>Note (optional)</span><input name="notes" maxLength={1000} placeholder="For example: bring scripts, costume fitting first"/></label>
        <div className={check.affected.length ? "call-warning warn" : "call-warning"} role="status" aria-live="polite">
          {day.noConflictData ? <p className="muted">This is a one-off event, so reported conflicts can’t be checked for it.</p> :
          !targets.length ? <p className="muted">Choose who is called to check for reported conflicts.</p> :
            check.affected.length ? <><strong>{check.affected.length} {check.affected.length === 1 ? "person has" : "people have"} a reported conflict on this day</strong>
              <ul>{check.affected.map(person => <li key={person.id}>{person.name} — {person.status === "unavailable" ? "unavailable" : "partly available"}{person.detail ? `: ${person.detail}` : ""}</li>)}</ul>
              <p className="muted">You can still add the call. Change the time or the group to avoid them.</p></> :
            <p>No reported conflicts for the people you chose.</p>}
          {check.unchecked.length > 0 && <p className="muted">Participant-access groups can’t be checked for conflicts here.</p>}
        </div>
        <button type="submit">Add call{targets.length > 1 ? "s" : ""}</button>
      </form>
    </aside>
  </div>;
}
