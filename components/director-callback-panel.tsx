import { confirmedProductionName } from "@/lib/production-display-name";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CallbackRoster, type CallbackRosterApplicant } from "@/components/callback-roster";
import { requireUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import type { AuditionRosterSlot } from "@/lib/audition-roster";
import { EASTERN_TIME_ZONE } from "@/lib/production-time";
import { syncGroupCallbackInvitationsAction } from "@/app/projects/[projectId]/auditions/actions";
import { PendingSubmitButton } from "@/components/pending-submit-button";

type RosterRow = {
  id: string;
  room_recommendation: string;
  callback_status: string;
  people: { display_name:string; full_name: string; preferred_name: string } | null;
  callback: { status: string; expires_at: string | null; audition_slots: { id: string; session_id: string; starts_at: string } | null } | null;
  draft: { callback_note: string; offer_note: string; updated_at: string } | null;
};

const statusLabels: Record<string,string> = { draft:"Invitation drafted", invited:"Invited · awaiting response", booked:"Confirmed", declined:"Declined", expired:"Invitation expired" };

export async function DirectorCallbackPanel({ projectId, standalone=false }: { projectId: string; standalone?:boolean }) {
  await requireUser();
  const supabase = await createSupabaseServerClient();
  const [{ data:project },{ data:allowed },{ data:canManage }] = await Promise.all([
    supabase.from("projects").select("title").eq("id",projectId).maybeSingle(),
    supabase.rpc("can_draft_audition_messages",{target_project_id:projectId}),
    supabase.rpc("can_manage_auditions",{target_project_id:projectId}),
  ]);
  if (!project || !allowed) notFound();

  const admin = createSupabaseAdminClient();
  const { data:sessions, error:sessionError } = await admin.from("audition_sessions")
    .select("id,title,location,starts_at,is_published,audition_slots(id,starts_at,slot_type,audition_submission_slots(audition_submissions(cancelled_at)))")
    .eq("project_id", projectId).eq("session_type", "callback").is("archived_at", null).order("starts_at");
  const titles = new Map((sessions??[]).map((session)=>[String(session.id),String(session.title)]));
  const slots: AuditionRosterSlot[] = (sessions??[]).flatMap((session)=>
    (session.audition_slots??[]).map((slot)=>({id:slot.id,startsAt:slot.starts_at,title:session.title})));
  const rows: RosterRow[] = [];
  let rosterError = false;
  for (let from=0; ; from+=500) {
    const { data,error } = await admin.from("audition_submissions")
      .select("id,room_recommendation,callback_status,people(display_name,full_name,preferred_name),callback:callback_invitations!callback_invitations_submission_id_fkey(status,expires_at,audition_slots(id,session_id,starts_at)),draft:audition_applicant_messages(callback_note,offer_note,updated_at)")
      .eq("project_id",projectId).is("cancelled_at",null).neq("status","cancelled").order("id").range(from,from+499);
    if (error) { rosterError = true; break; }
    rows.push(...(data??[]) as unknown as RosterRow[]);
    if ((data?.length??0)<500) break;
  }
  const applicants: CallbackRosterApplicant[] = rows.map((row) => {
    const invite = row.callback;
    const rawSlot = invite?.audition_slots;
    const slot = rawSlot ? {id:rawSlot.id,startsAt:rawSlot.starts_at,title:titles.get(rawSlot.session_id)??"Callbacks"} : null;
    const status = invite?.status === "invited" && invite.expires_at && Date.parse(invite.expires_at)<=Date.now() ? "expired" : invite?.status;
    const recommended = row.room_recommendation==="callback" || row.callback_status==="recommended";
    return {
      id:row.id, name:confirmedProductionName(row.people) || row.people?.preferred_name || row.people?.full_name || "Applicant", recommended, slot,
      status:status ? statusLabels[status] ?? status : recommended ? "Recommended · not invited" : "Not invited",
      callbackNote:row.draft?.callback_note??"", offerNote:row.draft?.offer_note??"", noteRevision:row.draft?.updated_at??"",
    };
  }).sort((a,b)=>(a.slot?.startsAt??"\uffff").localeCompare(b.slot?.startsAt??"\uffff")||a.name.localeCompare(b.name));

  return <div className={standalone?"page workspace-page":"stacked-form"}>
    {standalone?<><div className="form-actions"><Link className="button secondary" href={`/projects/${projectId}/auditions/control?step=invitations`}>Open Director Workspace</Link></div>
    <div className="page-header"><div><p className="eyebrow">{project.title}</p><h1>Callbacks &amp; applicant messages</h1>
      <p className="muted">See who is recommended, invited, or booked. Draft individual messages for callbacks or casting offers before communications are prepared.</p></div>
      <div className="top-actions">
        {canManage ? <Link className="button secondary" href={`/projects/${projectId}/auditions/control`}>Audition Room</Link> : null}
        <Link className="button secondary" href={`/projects/${projectId}/communications?compose=callbacks#compose`}>Open callback composer</Link>
      </div>
    </div>
    </>:null}
    <section className="panel" id="callback-sessions">
      <h3>Callback sessions</h3>
      {canManage && sessions?.some((session) => session.is_published && session.audition_slots?.some((slot) => slot.slot_type === "callback")) ?
        <form action={syncGroupCallbackInvitationsAction} className="stacked-form">
          <input type="hidden" name="projectId" value={projectId} />
          <p className="muted">When there’s one shared callback time, sync sends the calendar invitation to everyone already invited. Their ProdMind response stays pending until they reply.</p>
          <div><PendingSubmitButton pendingLabel="Syncing calendar invitations…">Sync group callback invitations</PendingSubmitButton></div>
        </form> : null}
      {sessions?.length ? <ul className="compact-list">{sessions.map((session) => {
        const sessionSlots = session.audition_slots ?? [];
        const groupSlot = sessionSlots.length === 1 && sessionSlots[0].slot_type === "callback" ? sessionSlots[0] : null;
        const bookings = (groupSlot?.audition_submission_slots ?? []) as unknown as Array<{
          audition_submissions: { cancelled_at: string | null } | null;
        }>;
        const booked = bookings.filter(({ audition_submissions }) => audition_submissions?.cancelled_at === null).length;
        return <li key={session.id}>
          <p><strong>{session.title}</strong> · {new Date(session.starts_at).toLocaleString("en-US", {
            dateStyle: "medium", timeStyle: "short", timeZone: EASTERN_TIME_ZONE
          })} ET · {session.location || "No location"} · {session.is_published ? "Published" : "Not published"}</p>
          {groupSlot ? <p>Group callback · {booked} confirmed · No RSVP cap</p>
            : <p>{sessionSlots.length} {sessionSlots.length === 1 ? "appointment" : "appointments"}</p>}
        </li>;
      })}</ul> : <p>No callback session yet. Add one before preparing invitations.</p>}
    </section>
    {sessionError || rosterError ? <p className="setup-warning" role="alert">The callback roster could not be loaded. Refresh or contact production management.</p> :
      <CallbackRoster projectId={projectId} applicants={applicants} slots={slots} showOfferNotes={standalone} />}
  </div>;
}
