import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { ProductionBookDirectory } from "@/components/production-book-directory";
import { loadProductionBookAccess } from "@/lib/production-book-access";
import { showsModuleLinks, showsNativeContent } from "@/lib/production-book-modules";

/** Staff preview: the already-loaded, already-authorized data plus how to build in-preview links. No credential exists. */
export type BookPreview = { data: NonNullable<Awaited<ReturnType<typeof loadProductionBookAccess>>>; href: (page: string) => string };
import { isAllDay } from "@/lib/production-all-day";
import { DeviceControls } from "@/components/device-controls";
import { acknowledgeFromMyBookAction, forgetThisDeviceAction } from "./actions";

type CalendarEvent = { id: string; title: string; starts_at: string; ends_at: string | null; location: string; status: string };
type Person = { id:string; display_name:string };
const dateOnly = (value: string | null) => value ? new Intl.DateTimeFormat("en-US", {
  month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
}).format(new Date(`${value}T00:00:00Z`)) : "TBD";

export async function ParticipantBookView({token="",view="home",ack,preview}: {token?:string;view?:string;ack?:string;preview?:BookPreview}) {
  const data = preview ? preview.data : await loadProductionBookAccess(token);
  const live = !preview;
  if (!data || data.link.scope_type === "calendar") notFound();
  const { project, settings, sections, directory, personAssignments, resources, events, calls, participantActions, moduleLinks, moduleModes } = data;
  // "Use outside links" hides native content for that section; its links are listed in its place.
  const announcements = showsNativeContent(moduleModes.announcements) ? data.announcements : [];
  const callSheets = showsNativeContent(moduleModes["call-sheets"]) ? data.callSheets : [];
  const nativeSchedule = showsNativeContent(moduleModes.schedule);
  const linksFor = (module: string) => showsModuleLinks(moduleModes[module]) ? moduleLinks.filter(link => link.module === module) : [];
  const renderLinks = (module: string) => linksFor(module).length > 0 && <section className="participant-book-section">
    <h2>Links for this section</h2><div className="resource-grid">
      {linksFor(module).map(resource=><a key={resource.id} href={resource.url} target="_blank" rel="noreferrer">
        <span>{resource.category}</span><strong>{resource.name}</strong><p>{resource.description}</p><small>Opens another site ↗</small>
      </a>)}
    </div></section>;
  const time = new Intl.DateTimeFormat("en-US", {
    weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: project.production_timezone,
  });
  const dayOnly = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: project.production_timezone });
  const eventWhen = (event: { starts_at: string; ends_at: string | null }) =>
    isAllDay(event.starts_at, event.ends_at, project.production_timezone) ? `${dayOnly.format(new Date(event.starts_at))} · All day` : dateTime(event.starts_at);
  const dateTime = (value: string | null) => value ? time.format(new Date(value)) : "TBD";
  const participant = personAssignments[0]?.people as unknown as Person | null;
  const sorted = (nativeSchedule ? events : []).flatMap(detail => {
    const event = detail.calendar_items as unknown as CalendarEvent | null;
    return event?.starts_at ? [{ detail, event }] : [];
  }).sort((a,b) => a.event.starts_at.localeCompare(b.event.starts_at));
  const byEvent = new Map(sorted.map(item => [item.event.id,item]));
  const myCalls = calls.filter(call => {
    const event = byEvent.get(call.calendar_item_id)?.event;
    return event && Date.parse(event.ends_at || event.starts_at) >= Date.now() - 2 * 60 * 60 * 1000;
  });
  const base = preview ? "" : `/production-book/${token}`;
  const pages = [
    {id:"home",label:"Home",enabled:true},
    {id:"my-calls",label:"My Calls",enabled:Boolean(participant) && sections.has("schedule") && myCalls.length>0,description:"Find your report time"},
    {id:"schedule",label:"Schedule",enabled:sections.has("schedule") && (sorted.length>0 || linksFor("schedule").length>0),description:"See rehearsals and performances"},
    {id:"updates",label:"Updates",enabled:announcements.length>0 || linksFor("announcements").length>0 || participantActions.length>0 || Boolean(participant && ack),description:"Read announcements and action items"},
    {id:"call-sheets",label:"Call Sheets",enabled:callSheets.length>0 || linksFor("call-sheets").length>0,description:"Open the published calls for the day"},
    {id:"resources",label:"Resources",enabled:resources.length>0,description:"Find scripts, forms, and links"},
    {id:"company",label:"Face Sheet",enabled:directory.length>0,description:"Find people and contact details"},
  ].filter(page=>page.enabled);
  const current = pages.find(page=>page.id===view);
  if (!current) notFound();
  const href = (page:string) => preview ? preview.href(page) : page === "home" ? base : `${base}/${page}`;
  const isCanceled = (item: typeof sorted[number]) =>
    item.detail.publication_status === "canceled" || item.event.status === "cancelled";
  const nextCall = myCalls.find(call=>{
    const item = byEvent.get(call.calendar_item_id);
    return item && !isCanceled(item) && Date.parse(item.event.ends_at || item.event.starts_at) > Date.now();
  });
  const nextEvent = sorted.find(item=>!isCanceled(item) && Date.parse(item.event.ends_at || item.event.starts_at) > Date.now());
  const next = nextCall ? byEvent.get(nextCall.calendar_item_id) : nextEvent;
  const contact = sections.has("overview") ? settings?.contact_email : null;

  const upcoming = sorted.filter(item=>Date.parse(item.event.ends_at || item.event.starts_at)>=Date.now());
  const past = sorted.filter(item=>Date.parse(item.event.ends_at || item.event.starts_at)<Date.now()).reverse();
  const renderSchedule = (items:typeof sorted) => <div className="book-schedule">{items.map(({event,detail}) => {
          const canceled = detail.publication_status === "canceled" || event.status === "cancelled";
          const eventCalls = calls.filter(call=>call.calendar_item_id===event.id);
          return <article key={event.id} className={canceled ? "canceled" : undefined}>
            <div><time>{eventWhen(event)}</time><h3>{event.title}</h3><p>{event.location || "Location TBD"}</p></div>
            <div>
              {canceled && <strong className="danger-text">Canceled</strong>}
              {detail.rehearsal_objectives && <p><strong>Objective:</strong> {detail.rehearsal_objectives}</p>}
              {detail.material && <p><strong>Material:</strong> {detail.material}</p>}
              {eventCalls.length > 0 && <ul>{eventCalls.map(call=><li key={call.id}>{dateTime(call.call_at)} report time</li>)}</ul>}
              {live && <a href={`/production-book/${token}/calendar.ics?event=${event.id}`}>Add this event</a>}
            </div>
          </article>;
        })}</div>;
  const pendingActionsPanel = participantActions.length ? <section className="participant-book-section">
        <h2>Needs your acknowledgment</h2>
        <ul className="compact-list">{participantActions.slice(0,view==="home" ? 3 : undefined).map(action=>{
          const target = action.subject_type==="calendar_item" ? "schedule" : action.subject_type==="call_sheet" ? "call-sheets" : "updates";
          return <li key={action.request_id}>
            <strong>{action.title}</strong>{action.due_at && <span>Due {dateTime(action.due_at)}</span>}
            <div className="top-actions">
              {pages.some(page=>page.id===target) && (view==="home" || target!=="updates") && <a className="button secondary" href={href(target)}>Open {target==="call-sheets" ? "call sheets" : target}</a>}
              {live ? <form action={acknowledgeFromMyBookAction}>
                <input type="hidden" name="token" value={token}/><input type="hidden" name="requestId" value={action.request_id}/>
                <button aria-label={`Acknowledge ${action.title}`}>I’ve read this</button>
              </form> : <button type="button" disabled>I’ve read this (not available in preview)</button>}
            </div>
          </li>;
        })}</ul>
        {view==="home" && participantActions.length>3 && <a href={href("updates")}>See all requests</a>}
      </section> : null;

  return <div className="participant-book">
    <a className="participant-book-skip" href="#book-content">Skip to content</a>
    <header className={`participant-book-hero ${view === "home" ? "book-home-hero" : "book-inner-hero"}`}>
      {view === "home" && project.poster_image_url && <Image unoptimized src={project.poster_image_url} alt="" width={160} height={160}/>}
      <div><p className="eyebrow">Production Book</p><h1>{view === "home" ? project.title : current.label}</h1>
        {view !== "home" ? <a className="book-project-link" href={href("home")}>{project.title}</a>
          : participant?.display_name && <p className="participant-greeting">Hi, {participant.display_name}</p>}
        {view === "home" && sections.has("overview") && (settings?.overview || settings?.venue_details || project.starts_on || project.ends_on) && project.venue && <p>{project.venue}</p>}
      </div>
    </header>
    <nav className="participant-book-nav" aria-label="Production Book sections">
      {pages.map(page=><a key={page.id} aria-current={view===page.id ? "page" : undefined} href={href(page.id)}>{page.label}</a>)}
    </nav>
    <div id="book-content" className="book-content" tabIndex={-1}>
      {view==="updates" && ack==="recorded" && <p role="status" className="setup-success">Acknowledgment recorded.</p>}
      {view==="updates" && ack==="unavailable" && <p role="alert" className="setup-warning">This request was already handled or is no longer current.</p>}
      {view==="updates" && pendingActionsPanel}
      {view === "home" && <>
        {participant && !participant.display_name && <section className="participant-book-section">
          <h2>Confirm your production name</h2>
          <p>Choose the name you want the team to see on the face sheet and rosters.</p>
          <Link className="button secondary" href="/profile-access">Open my secure profile</Link>
        </section>}
        {(sorted.length>0 || contact) && <div className="book-home-top">
          {sorted.length>0 && <section className="book-next-call">
            <p className="eyebrow">{participant ? "Your next call" : "Next on the schedule"}</p>
            {next && (!participant || nextCall) ? <>
              <h2>{next.event.title}</h2>
              <p><strong>{participant && nextCall ? "Report" : nextCall ? "Report" : isAllDay(next.event.starts_at, next.event.ends_at, project.production_timezone) ? "" : "Starts"} {nextCall ? dateTime(nextCall.call_at) : eventWhen(next.event)}</strong></p>
              <p>{next.event.location || "Location to be announced"}</p>
              {nextCall?.notes && <p className="book-prose">{nextCall.notes}</p>}
            </> : <><h2>{participant ? "No upcoming calls" : "No upcoming events"}</h2>
              <p>{participant ? "Your calls will appear here when stage management publishes them." : "Check back for the published schedule."}</p></>}
            <a className="button" href={href(participant && myCalls.length ? "my-calls" : "schedule")}>{participant && myCalls.length ? "Open My Calls" : "Open the schedule"}</a>
          </section>}
          {contact && <section className="book-help-card">
            <h2>Need help?</h2><p>If you’re running late, can’t attend, or aren’t sure where to go, tell the production manager.</p>
            <a className="button secondary" href={`mailto:${contact}`}>Email the production manager</a>
          </section>}
        </div>}
        {pendingActionsPanel}
        <div className="book-shortcuts">{pages.filter(page=>page.id!=="home").map(page=><a key={page.id} href={href(page.id)}>
          <strong>{page.label}</strong><span>{page.description}</span><span aria-hidden="true">→</span>
        </a>)}</div>
        {sections.has("announcements") && announcements[0] && <section className="participant-book-section">
          <h2>{announcements[0].pinned ? "Pinned update" : "Latest update"}</h2><h3>{announcements[0].title}</h3><p className="book-prose">{announcements[0].body}</p>
          <a href={href("updates")}>See all updates</a>
        </section>}
      </>}
      {view === "home" && sections.has("overview") && (settings?.overview || settings?.venue_details || project.starts_on || project.ends_on) && <section id="overview" className="participant-book-section">
        <h2>About the production</h2>{(project.starts_on || project.ends_on) && <p>{[project.starts_on,project.ends_on].filter(Boolean).map(dateOnly).join(" – ")}</p>}{settings?.overview && <p className="book-prose">{settings.overview}</p>}
        {settings?.venue_details && <div className="book-notice"><strong>Venue and arrival</strong><p>{settings.venue_details}</p></div>}
      </section>}
      {view === "my-calls" && <section id="my-calls" className="participant-book-section accent-section">
        <h2>Upcoming calls</h2>
        {myCalls.length ? <div className="participant-call-grid">{myCalls.map(call => {
          const item = byEvent.get(call.calendar_item_id);
          if (!item) return null;
          return <article key={call.id}><time dateTime={call.call_at}>Report {dateTime(call.call_at)}</time><h3>{item.event.title}</h3>
            {(item.detail.publication_status === "canceled" || item.event.status === "cancelled") && <strong className="danger-text">Canceled</strong>}
            <p>{item.event.location || "Location to be announced"}</p>
            {item.detail.rehearsal_objectives && <p>{item.detail.rehearsal_objectives}</p>}{call.notes && <p>{call.notes}</p>}
            {call.release_at && <small>Release: {dateTime(call.release_at)}</small>}
          </article>;
        })}</div> : <p className="muted">You have no upcoming calls.</p>}
      </section>}
      {view === "schedule" && <section id="schedule" className="participant-book-section">
        <h2>Production schedule</h2>{nativeSchedule && <p className="muted">Times shown in {project.production_timezone}.</p>}
        {nativeSchedule && (live ? <><p><a className="button secondary" href={`/production-book/${token}/calendar.ics`}>Calendar feed</a></p>
        <small>Copy the feed URL into your calendar app. Refresh timing depends on the app.</small></>
        : <small>Participants see a personal calendar feed here. Feeds are not shown in preview.</small>)}
        {nativeSchedule && (upcoming.length ? renderSchedule(upcoming) : <p>No upcoming events are published.</p>)}
        {nativeSchedule && past.length>0 && <details className="assignment-card">
          <summary>Past events ({past.length})</summary>{renderSchedule(past)}
        </details>}
      </section>}
      {view === "schedule" && renderLinks("schedule")}
      {view === "updates" && announcements.length>0 && <section id="announcements" className="participant-book-section">
        <h2>Announcements</h2>{announcements.length ? <div className="announcement-grid">
          {announcements.map(item=><article key={item.id} className={item.pinned ? "pinned" : undefined}><h3>{item.title}</h3><p>{item.body}</p><small>{dateTime(item.published_at)}</small></article>)}
        </div> : <p className="muted">No current announcements.</p>}
      </section>}
      {view === "updates" && renderLinks("announcements")}
      {view === "call-sheets" && <section id="call-sheets" className="participant-book-section">
        <h2>Daily call sheets</h2><p className="muted">Each revision records the calls at publication. Check the live schedule for changes.</p>
        {callSheets.map(sheet=><details className="assignment-card" key={sheet.id}>
          <summary><strong>{sheet.title}</strong><span>{dateOnly(sheet.sheet_date)} · Revision {sheet.revision}</span></summary>
          <p className="book-prose">{sheet.notes}</p><small>Published {dateTime(sheet.published_at)}</small>
          {sheet.schedule_snapshot?.map(event=><article key={event.id}>
            <h3>{event.title}</h3><p>{dateTime(event.starts_at)} · {event.location || "Location TBD"}</p>
            {event.objectives && <p>{event.objectives}</p>}{event.material && <p>{event.material}</p>}
            {event.calls.length > 0 && <ul>{event.calls.map((call,index)=><li key={index}>{dateTime(call.call_at)} report
              {call.release_at ? ` · Release ${dateTime(call.release_at)}` : ""}</li>)}</ul>}
          </article>)}
          {sheet.announcements.length>0 && <>
            <h3>Updates for this call sheet</h3>
            {sheet.announcements.map(item=><div key={item.id}><strong>{item.title}</strong><p className="book-prose">{item.body}</p></div>)}
          </>}
          {sheet.resources.length>0 && <ul>{sheet.resources.map(resource=><li key={resource.id}><a href={resource.url} target="_blank" rel="noreferrer">{resource.name}</a></li>)}</ul>}
          {contact && <p><a href={`mailto:${contact}`}>Contact the production manager</a></p>}
          {live && <p><a href={`/production-book/${token}/download.pdf?sheet=${sheet.id}`}>Download revision PDF</a></p>}
        </details>)}
        {!callSheets.length && !linksFor("call-sheets").length && <p className="muted">No daily call sheets have been published.</p>}
      </section>}
      {view === "call-sheets" && renderLinks("call-sheets")}
      {view === "resources" && <section id="resources" className="participant-book-section">
        <h2>Links and materials</h2>{!resources.length && <p>No resources have been published yet.</p>}<div className="resource-grid">
          {resources.map(resource=><a key={resource.id} href={resource.url} target="_blank" rel="noreferrer">
            <span>{resource.category}</span><strong>{resource.name}</strong><p>{resource.description}</p><small>Opens another site ↗</small>
          </a>)}
        </div>
      </section>}
      {view === "company" && <section id="directory" className="participant-book-section">
        <h2>Company by production group</h2>
        {directory.length ? <ProductionBookDirectory entries={directory}/> : <p>Company members will appear here after accepting their roles.</p>}
      </section>}
      {view !== "home" && <div className="book-document-actions"><PrintButton label="Print this page"/>
        {live && <a href={`${base}/download.pdf`}>Download Production Book PDF</a>}</div>}
    </div>
    <footer className="participant-book-footer"><strong>{project.title}</strong>
      {live && data.link.scope_type === "person" && <DeviceControls token={token} forget={forgetThisDeviceAction}/>}
      {contact && <a href={`mailto:${contact}`}>Email the production manager</a>}
    </footer>
  </div>;
}
