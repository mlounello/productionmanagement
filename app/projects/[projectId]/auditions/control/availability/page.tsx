import { confirmedProductionName, productionRosterName } from "@/lib/production-display-name";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { CompanyAvailabilityViewer } from "@/components/company-availability-viewer";
import { requireUser } from "@/lib/auth";
import { buildCompanyAvailabilityCalls, type CompanyAvailabilityPerson, type CompanyAvailabilityResponse } from "@/lib/company-availability";
import { directorStep } from "@/lib/director-workflow";
import type { ConflictCalendarSnapshot, ConflictWindowSnapshot } from "@/lib/rehearsal-conflicts";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

type PersonName = { display_name:string; full_name: string; preferred_name: string };
type CastingApplicant = {
  id: string;
  person_id: string;
  submitted_at: string;
  people: PersonName | null;
  callback: { status: string } | null;
  submitted_name: string | null;
  schedule_response: Pick<CompanyAvailabilityResponse, "responses" | "one_off_conflicts"> | null;
};
type CastAssignment = { person_id: string; people: PersonName | null; project_roles: { name: string } | null };

const rosters = [
  { id: "applicants", label: "Audition applicants" },
  { id: "callbacks", label: "Confirmed callbacks" },
  { id: "cast", label: "Accepted cast" },
] as const;

function castingPerson(id: string, name: string): CompanyAvailabilityPerson {
  return { id, name, email: "", roles: [], roleGroups: ["cast"] };
}

export default async function CastingAvailabilityPage({ params, searchParams }: {
  params: Promise<{ projectId: string }>;
  searchParams?: Promise<{ roster?: string; person?: string; from?: string }>;
}) {
  const parsedProject = z.string().uuid().safeParse((await params).projectId);
  if (!parsedProject.success) notFound();
  const projectId = parsedProject.data;
  const query = await searchParams;
  const roster = rosters.find((option) => option.id === query?.roster)?.id ?? "applicants";
  const personId = z.string().uuid().safeParse(query?.person).data;
  const base = `/projects/${projectId}/auditions/control`;
  const from = directorStep(query?.from);
  const rosterPath = (value: typeof roster) => `${base}/availability?${new URLSearchParams({ roster: value, from })}`;
  await requireUser(personId ? `${rosterPath(roster)}&person=${personId}` : rosterPath(roster));
  const supabase = await createSupabaseServerClient();
  const [{ data: project }, { data: allowed }] = await Promise.all([
    supabase.from("projects").select("title").eq("id", projectId).maybeSingle(),
    supabase.rpc("can_manage_auditions", { target_project_id: projectId }),
  ]);
  if (!project || !allowed) notFound();

  const admin = createSupabaseAdminClient();
  const [windowsResult, calendarResult, castResult, savedResult, offersResult] = await Promise.all([
    admin.from("project_conflict_windows").select("id,label,recurrence_type,day_of_week,event_date,starts_at,ends_at,call_type,max_call_minutes,collect_preferences,applies_to,required,instructions,schedule_category,location,include_in_audition")
      .eq("project_id", projectId).eq("active", true).in("applies_to", ["cast", "all"]),
    admin.from("project_conflict_calendars").select("starts_on,ends_on,excluded_dates").eq("project_id", projectId).maybeSingle(),
    roster === "cast" ? admin.from("role_assignments").select("person_id,people(display_name),project_roles!inner(name)")
      .eq("project_id", projectId).eq("status", "accepted").eq("project_roles.role_group", "cast") : Promise.resolve({ data: [], error: null }),
    roster === "cast" ? admin.from("rehearsal_conflict_responses").select("id,person_id,source_type,source_id,responses,one_off_conflicts,submitted_at")
      .eq("project_id", projectId).neq("source_type", "audition_submission") : Promise.resolve({ data: [], error: null }),
    roster === "cast" ? admin.from("casting_offers").select("id").eq("project_id", projectId).neq("status", "superseded") : Promise.resolve({ data: [], error: null }),
  ]);
  let loadFailed = [windowsResult, calendarResult, castResult, savedResult, offersResult].some((result) => Boolean(result.error));
  const applicants: CastingApplicant[] = [];
  for (let offset = 0; !loadFailed; offset += 500) {
    const { data, error } = await admin.from("audition_submissions")
      .select("id,person_id,submitted_at,people(display_name,full_name,preferred_name),callback:callback_invitations!callback_invitations_submission_id_fkey(status),submitted_name:answers->>full_name,schedule_response:answers->production_schedule_conflicts")
      .eq("project_id", projectId).is("cancelled_at", null).neq("status", "cancelled")
      .order("submitted_at", { ascending: false }).order("id").range(offset, offset + 499);
    if (error) { loadFailed = true; break; }
    applicants.push(...(data ?? []) as unknown as CastingApplicant[]);
    if ((data?.length ?? 0) < 500) break;
  }

  const people = new Map<string, CompanyAvailabilityPerson>();
  if (roster === "cast") {
    for (const assignment of (castResult.data ?? []) as unknown as CastAssignment[]) {
      if (!assignment.people || !assignment.project_roles) continue;
      const person = people.get(assignment.person_id) ?? castingPerson(
        assignment.person_id, productionRosterName(assignment.people,assignment.person_id),
      );
      if (!person.roles.includes(assignment.project_roles.name)) person.roles.push(assignment.project_roles.name);
      people.set(person.id, person);
    }
  } else {
    for (const applicant of applicants) {
      if (roster === "callbacks" && applicant.callback?.status !== "booked") continue;
      if (people.has(applicant.person_id)) continue;
      people.set(applicant.person_id, castingPerson(
        applicant.person_id, confirmedProductionName(applicant.people) || applicant.people?.preferred_name || applicant.people?.full_name || applicant.submitted_name || "Applicant",
      ));
    }
  }

  const activeOfferIds = new Set((offersResult.data ?? []).map(({ id }) => id));
  const responses: CompanyAvailabilityResponse[] = ((savedResult.data ?? []) as unknown as Omit<CompanyAvailabilityResponse, "general_notes">[])
    .filter((response) => people.has(response.person_id) && (response.source_type !== "casting_offer" || activeOfferIds.has(response.source_id)))
    .map((response) => ({ ...response, general_notes: "" }));
  for (const applicant of applicants) {
    if (!people.has(applicant.person_id) || !Array.isArray(applicant.schedule_response?.responses)) continue;
    responses.push({
      id: applicant.id, person_id: applicant.person_id, source_type: "audition_submission", source_id: applicant.id,
      responses: applicant.schedule_response.responses, one_off_conflicts: applicant.schedule_response.one_off_conflicts ?? [],
      general_notes: "", submitted_at: applicant.submitted_at,
    });
  }

  const calls = buildCompanyAvailabilityCalls({
    windows: (windowsResult.data ?? []) as ConflictWindowSnapshot[],
    calendar: (calendarResult.data ?? null) as ConflictCalendarSnapshot,
    people: [...people.values()], responses, showNotes: false,
  });
  const back = new URLSearchParams({ step: from });
  if (personId && (from === "auditions" || from === "callbacks")) {
    const applicant = applicants.find((row) => row.person_id === personId && (from !== "callbacks" || row.callback?.status === "booked"));
    if (applicant) back.set("applicant", applicant.id);
  }

  return <div className="page workspace-page company-availability-page">
    <header className="page-header">
      <div><p className="eyebrow">{project.title}</p><h1>Casting availability</h1>
        <p className="muted">Select a rehearsal to see who can attend, who has a time conflict, and who hasn’t answered. Use By Person to review a candidate’s full schedule. All times are Eastern.</p>
      </div>
      <div className="top-actions no-print"><Link className="button secondary" href={`${base}?${back}`}>Back to Director Workspace</Link></div>
    </header>
    <nav className="form-actions no-print" aria-label="Availability roster">
      {rosters.map((option) => <Link key={option.id} href={rosterPath(option.id)}
        className={option.id === roster ? "button" : "button secondary"} aria-current={option.id === roster ? "page" : undefined}>{option.label}</Link>)}
    </nav>
    {loadFailed ? <p className="setup-warning" role="alert">Casting availability could not be loaded. Refresh or contact production management.</p>
      : !calls.length ? <section className="panel"><h2>No dated calls yet</h2><p>Rehearsals will appear once the production team sets up the rehearsal period and call windows.</p></section>
      : !people.size ? <section className="panel"><h2>No one in this roster yet</h2><p>Choose another roster to review availability.</p></section>
      : <CompanyAvailabilityViewer key={`${roster}:${personId ?? ""}`} calls={calls}
        people={[...people.values()].sort((a, b) => a.name.localeCompare(b.name))}
        personLabel={roster === "cast" ? "cast member" : "applicant"} initialPersonId={personId && people.has(personId) ? personId : undefined} />}
  </div>;
}
