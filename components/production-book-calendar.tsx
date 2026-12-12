"use client";

import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin from "@fullcalendar/interaction";

const tones = {
  green: { color: "#006b54", text: "#ffffff" }, gold: { color: "#fcc917", text: "#1f2937" },
  red: { color: "#b01c2e", text: "#ffffff" }, none: { color: "#6b7280", text: "#ffffff" },
} as const;
type Tone = keyof typeof tones;

export function ProductionBookCalendar({ events, planned = [], zone, onSelect, onDateClick }: {
  events: Array<{id:string; title:string; start:string; end?:string; canceled:boolean; tone?:Tone; status?:string}>;
  planned?: Array<{id:string; title:string; start:string; end?:string; tone:Tone; status:string}>; zone:string; onSelect?: (id:string) => void; onDateClick?: (date:string) => void;
}) {
  // Open on the next upcoming day (event or schedule day); if everything is past, the most recent one.
  const todayKey = new Date().toISOString().slice(0, 10);
  const dates = [...events, ...planned].map(item => item.start).sort();
  const startDate = dates.find(date => date.slice(0, 10) >= todayKey) ?? dates[dates.length - 1];
  return <div className="panel">
    <h2>Production calendar</h2>
    <p className="muted">Calendar times use {zone}. An outlined day is on your production schedule and has no calls yet; a filled day has calls added. Select a day to continue.</p>
    <p className="book-calendar-legend" aria-label="Color key">
      <span><i style={{background:tones.green.color}}/>Everyone who answered is available</span>
      <span><i style={{background:tones.gold.color}}/>Someone has a conflict</span>
      <span><i style={{background:tones.red.color}}/>Nobody available</span>
      <span><i style={{background:tones.none.color}}/>No answers yet</span>
    </p>
    <FullCalendar
      plugins={[dayGridPlugin,timeGridPlugin,interactionPlugin]}
      dateClick={info => onDateClick?.(info.dateStr.slice(0, 10))}
      timeZone="UTC"
      initialDate={startDate}
      initialView="dayGridMonth"
      headerToolbar={{left:"prev,next today",center:"title",right:"dayGridMonth,timeGridWeek,timeGridDay"}}
      height="auto"
      eventDisplay="block"
      eventDidMount={info => {
        const summary = String(info.event.extendedProps.summary ?? "");
        if (summary) { info.el.setAttribute("title", `${info.event.title}: ${summary}`); info.el.setAttribute("aria-label", `${info.event.title}. ${summary}`); }
      }}
      events={[
        // Calls added: filled. Colored by availability when it is known.
        ...events.map(event => {
          const tone = event.tone ? tones[event.tone] : { color: "#145747", text: "#ffffff" };
          return {id:event.id,title:event.canceled ? `Canceled: ${event.title}` : event.title,extendedProps:{summary:event.canceled ? "Canceled" : `Calls added${event.status ? ` — ${event.status}` : ""}`},
            start:event.start+"Z",end:event.end ? event.end+"Z" : undefined,
            backgroundColor:event.canceled ? "#6b7280" : tone.color,borderColor:event.canceled ? "#6b7280" : tone.color,textColor:event.canceled ? "#ffffff" : tone.text};
        }),
        // No calls yet: outline only.
        ...planned.map(day => ({id:`plan:${day.id}`,title:day.title,extendedProps:{summary:`No calls yet — ${day.status}`},start:day.start+"Z",end:day.end ? day.end+"Z" : undefined,
          backgroundColor:"#ffffff",borderColor:tones[day.tone].color,textColor:"#1f2937",classNames:["book-planned-day"]})),
      ]}
      eventClick={info => {
        if (onSelect) { onSelect(info.event.id.startsWith("plan:") ? info.event.id.slice(5) : info.event.id); return; }
        if (info.event.id.startsWith("plan:")) {
          const row = document.getElementById(`plan-${info.event.id.slice(5)}`);
          row?.scrollIntoView({block:"center"}); row?.querySelector("button")?.focus({preventScroll:true});
          return;
        }
        const detail = document.getElementById(`book-event-${info.event.id}`);
        if (detail instanceof HTMLDetailsElement) {
          detail.open = true;
          detail.scrollIntoView({block:"start"});
          detail.querySelector("summary")?.focus({preventScroll:true});
        }
      }}
    />
  </div>;
}
