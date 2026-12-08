"use client";

import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";

export function ProductionBookCalendar({ events, zone }: {
  events: Array<{id:string; title:string; start:string; end?:string; canceled:boolean}>; zone:string;
}) {
  return <div className="panel">
    <h2>Production calendar</h2>
    <p className="muted">Calendar times use {zone}. Select an event to open its editing controls below.</p>
    <FullCalendar
      plugins={[dayGridPlugin,timeGridPlugin]}
      timeZone="UTC"
      initialDate={events[0]?.start}
      initialView="dayGridMonth"
      headerToolbar={{left:"prev,next today",center:"title",right:"dayGridMonth,timeGridWeek,timeGridDay"}}
      height="auto"
      events={events.map(event => ({id:event.id,title:event.canceled ? `Canceled: ${event.title}` : event.title,
        start:event.start+"Z",end:event.end ? event.end+"Z" : undefined,color:event.canceled ? "#6b7280" : "#145747"}))}
      eventClick={info => {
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
