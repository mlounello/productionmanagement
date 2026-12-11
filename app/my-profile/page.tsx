import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { ProductionDisplayNameFields } from "@/components/production-display-name-fields";
import { ProfileHeadshotUploader } from "@/components/profile-headshot-uploader";
import { PublicityBioField, PublicityBioPreview } from "@/components/publicity-bio-field";
import { StatusBadge } from "@/components/ui/status-badge";
import { FormDraftPreserver } from "@/components/form-draft-preserver";
import { projectOperationsEnabled } from "@/lib/project-lifecycle";
import {
  approveMyPublicitySubmissionAction,
  connectMyProfileAction,
  confirmMyProductionNameAction,
  requestMyEmailChangeAction,
  setMyProjectBioRequiredAction,
  updateMyProjectPublicityBioAction,
  updateMyPublicityProfileAction
} from "@/app/my-profile/actions";

export const dynamic = "force-dynamic";

type Profile = {
  id: string; display_name: string; display_first_name: string; display_last_name: string; display_name_staff_entered: boolean; email: string; vendor_number: string; phone: string; pronouns: string;
  publicity_bio: string; publicity_headshot_url: string; publicity_profile_version: number;
  performance_interests:string[];technical_interests:string[];vocal_range:string;instruments:string;special_skills:string;performance_experience:string;technical_experience:string;certifications_training:string;dance_styles:string[];dance_experience:string;
};
type Submission = { id: string; project_id: string; credited_name: string; bio: string; headshot_url: string; status: string; playbill_submission_status: string; playbill_locked_at: string | null; playbill_review_reason: string; source_profile_version: number; bio_required: boolean; projects: { title: string } | null };
type PublicitySettings = { project_id: string; bio_due_on: string | null; headshot_due_on: string | null; bio_character_limit: number };
type Assignment = { id: string; status: string; is_guest_artist: boolean; projects: { id: string; title: string; starts_on: string | null; ends_on: string | null } | null; project_roles: { name: string; role_group: string; department: string } | null };
type Accomplishment = { id: string; title: string; accomplishment_type: string; issuer: string; awarded_on: string | null; description: string; projects: { title: string } | null };
type VisibleNote = { id: string; note: string; created_at: string; projects: { title: string } | null };
type AvailabilityAccess = { project_id: string; active: boolean; projects: { id: string; title: string } | null };

function titleCase(value: string) { return value.split("_").map((part) => part.slice(0, 1).toUpperCase() + part.slice(1)).join(" "); }
function formatDate(value: string | null) {
  return value ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`)) : "Date not listed";
}
function formatStatus(value: string) { return value.split("_").map((part) => part.slice(0, 1).toUpperCase() + part.slice(1)).join(" "); }

export default async function MyProfilePage({ searchParams }: { searchParams?: Promise<{ error?: string; success?: string }> }) {
  const user = await requireUser();
  const query = await searchParams;
  const supabase = await createSupabaseServerClient();
  const { data: profile } = await supabase
    .from("people")
    .select("id, display_name, display_first_name, display_last_name, display_name_staff_entered, email, vendor_number, phone, pronouns, publicity_bio, publicity_headshot_url, publicity_profile_version, performance_interests, technical_interests, vocal_range, instruments, special_skills, performance_experience, technical_experience, certifications_training, dance_styles, dance_experience")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (!profile) return (
    <div className="page workspace-page"><section className="panel" style={{ maxWidth: 680 }}>
      <p className="eyebrow">My Profile</p><h1>Connect your profile</h1>
      <p className="muted">We will securely match your verified sign-in email to the person already on file. If no record exists, one will be created.</p>
      {query?.error ? <p className="setup-warning">{query.error}</p> : null}
      <form action={connectMyProfileAction}><button type="submit">Connect my profile</button></form>
    </section></div>
  );

  const typedProfile = profile as Profile;
  const admin = createSupabaseAdminClient();
  const [{ data: submissions }, { data: assignments }, { data: accomplishments }, { data: notes }, { data: publicitySettings }, { data: availabilityAccess }] = await Promise.all([
    supabase.from("project_publicity_submissions").select("id, project_id, credited_name, bio, headshot_url, status, playbill_submission_status, playbill_locked_at, playbill_review_reason, source_profile_version, bio_required, projects(title)").eq("person_id", typedProfile.id).order("updated_at", { ascending: false }),
    supabase.from("role_assignments").select("id, status, is_guest_artist, projects(id, title, starts_on, ends_on), project_roles(name, role_group, department)").eq("person_id", typedProfile.id).order("created_at", { ascending: false }),
    supabase.from("profile_accomplishments").select("id, title, accomplishment_type, issuer, awarded_on, description, projects(title)").eq("person_id", typedProfile.id).eq("visibility", "client_visible").order("awarded_on", { ascending: false }),
    supabase.from("person_notes").select("id, note, created_at, projects(title)").eq("person_id", typedProfile.id).eq("visibility", "client_visible").order("created_at", { ascending: false }),
    supabase.from("project_publicity_settings").select("project_id, bio_due_on, headshot_due_on, bio_character_limit"),
    admin.from("project_availability_viewers").select("project_id,active,projects(id,title)").eq("person_id", typedProfile.id).eq("active", true)
  ]);
  const submissionRows = (submissions ?? []) as unknown as Submission[];
  const projectIds = [...new Set(submissionRows.map((submission) => submission.project_id))];
  const { data: publicityProjects } = projectIds.length ? await admin.from("projects").select("id,status,operations_suspended").in("id", projectIds) : { data: [] };
  const livePublicityProjects = new Set((publicityProjects ?? []).filter(projectOperationsEnabled).map((project) => project.id));
  const assignmentRows = (assignments ?? []) as unknown as Assignment[];
  const accomplishmentRows = (accomplishments ?? []) as unknown as Accomplishment[];
  const noteRows = (notes ?? []) as unknown as VisibleNote[];
  const availabilityRows = (availabilityAccess ?? []) as unknown as AvailabilityAccess[];
  const profileFormId = `my-profile-form-${typedProfile.id}`;
  const settingsByProject = new Map(((publicitySettings ?? []) as PublicitySettings[]).map((item) => [item.project_id, item]));
  const rolesByProject = new Map<string, string[]>();
  for (const assignment of assignmentRows) {
    const projectId = assignment.projects?.id;
    const role = assignment.project_roles?.name;
    if (!projectId || !role) continue;
    const roles = rolesByProject.get(projectId) ?? [];
    if (!roles.includes(role)) roles.push(role);
    rolesByProject.set(projectId, roles);
  }

  return (
    <div className="page workspace-page">
      <div className="page-header"><div><p className="eyebrow">My Profile</p><h1>{typedProfile.display_name || "Your production profile"}</h1><p className="muted">Keep your contact and publicity information current without creating or remembering a password.</p></div></div>
      {query?.error ? <p className="setup-warning">{query.error}</p> : null}
      {query?.success ? <p className="setup-success">{query.success}</p> : null}

      {availabilityRows.length ? <section className="panel workspace-section">
        <p className="eyebrow">Project Tools</p><h2>Cast availability access</h2>
        <p className="muted">These read-only project views remain available here after the secure email invitation has been used.</p>
        <div className="compact-list">{availabilityRows.map((access) => <div className="compact-row" key={access.project_id}><div><strong>{access.projects?.title ?? "Production"}</strong><span>Cast conflicts and availability calendar</span></div><Link className="button" href={`/projects/${access.project_id}/availability`}>View Cast Availability</Link></div>)}</div>
      </section> : null}

      <section className="panel workspace-section" id="production-name">
        {typedProfile.display_name ? typedProfile.display_name_staff_entered
          ? <p>Production staff entered <strong>{typedProfile.display_name}</strong>. Review or change it below.</p>
          : <p>Confirmed as <strong>{typedProfile.display_name}</strong></p>
          : <p>Confirm your production name to add it to the face sheet and rosters.</p>}
        <form action={confirmMyProductionNameAction} className="stacked-form">
          <input type="hidden" name="personId" value={typedProfile.id}/>
          <ProductionDisplayNameFields initialFirst={typedProfile.display_first_name} initialLast={typedProfile.display_last_name}/>
          <button>Confirm my production name</button>
        </form>
      </section>

      <div className="grid two">
        <section className="panel">
          <p className="eyebrow">Profile Details</p><h2>Your information</h2>
          <form id={profileFormId} action={updateMyPublicityProfileAction} className="stacked-form">
            <FormDraftPreserver formId={profileFormId} storageKey={`my-profile-fields:${typedProfile.id}`} excludeNames={["personId", "bio"]} clearWhenSuccessIncludes="Profile saved." />
            <input type="hidden" name="personId" value={typedProfile.id} />
            <div className="form-row">
              <label className="field"><span>Pronouns</span><input name="pronouns" defaultValue={typedProfile.pronouns} /></label>
              <label className="field"><span>90#</span><input name="vendorNumber" defaultValue={typedProfile.vendor_number} /></label>
            </div>
            <label className="field"><span>Phone number</span><input name="phone" type="tel" defaultValue={typedProfile.phone} /></label>
            <details className="drawer-section"><summary>Interests, skills, and experience</summary><label className="field"><span>Technical interests (comma separated)</span><textarea name="technicalInterests" rows={3} defaultValue={typedProfile.technical_interests.join(", ")}/></label><label className="field"><span>Performance interests (comma separated)</span><textarea name="performanceInterests" rows={3} defaultValue={typedProfile.performance_interests.join(", ")}/></label><div className="form-row"><label className="field"><span>Vocal range</span><input name="vocalRange" defaultValue={typedProfile.vocal_range}/></label><label className="field"><span>Dance styles (comma separated)</span><input name="danceStyles" defaultValue={typedProfile.dance_styles.join(", ")}/></label></div><label className="field"><span>Instruments and proficiency</span><textarea name="instruments" rows={3} defaultValue={typedProfile.instruments}/></label><label className="field"><span>Special skills</span><textarea name="specialSkills" rows={3} defaultValue={typedProfile.special_skills}/></label><label className="field"><span>Performance experience</span><textarea name="performanceExperience" rows={4} defaultValue={typedProfile.performance_experience}/></label><label className="field"><span>Technical experience</span><textarea name="technicalExperience" rows={4} defaultValue={typedProfile.technical_experience}/></label><label className="field"><span>Dance and movement experience</span><textarea name="danceExperience" rows={3} defaultValue={typedProfile.dance_experience}/></label><label className="field"><span>Certifications and training</span><textarea name="certificationsTraining" rows={3} defaultValue={typedProfile.certifications_training}/></label></details>
            <PublicityBioField name="bio" label="Overall publicity bio" initialValue={typedProfile.publicity_bio} previewName={typedProfile.display_name || "Your production name"} previewRole="Role supplied by each production" characterLimit={350} draftKey={`my-profile-bio:${typedProfile.id}`} clearDraftWhenSuccessIncludes="Profile saved." />
            <p className="muted">New productions begin with this reusable 350-character bio. Saving it also fills any empty, unlocked show bio; a show-specific bio you already edited is never overwritten.</p>
            <button type="submit">Save my profile</button>
          </form>

          <hr />
          <form action={requestMyEmailChangeAction} className="stacked-form">
            <label className="field"><span>Email address</span><input name="email" type="email" defaultValue={typedProfile.email} required /></label>
            <p className="muted">For security, a changed address must be verified from the new inbox before it updates here.</p>
            <button type="submit" className="secondary">Verify a new email</button>
          </form>
        </section>

        <section className="panel">
          <p className="eyebrow">Reusable Headshot</p><h2>Crop and upload</h2>
          {typedProfile.publicity_headshot_url ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={typedProfile.publicity_headshot_url} alt={`${typedProfile.display_name || "Production contributor"} headshot`} style={{ width: "100%", maxWidth: 360, borderRadius: 12, marginBottom: 16 }} />
              <p><a className="button secondary" href={`/api/people/${typedProfile.id}/headshot/download`}>Download my headshot</a></p>
            </>
          ) : <div className="headshot-placeholder"><span>{typedProfile.display_name || "Production contributor".slice(0, 1).toUpperCase()}</span></div>}
          <ProfileHeadshotUploader personId={typedProfile.id} />
        </section>
      </div>

      <section className="panel workspace-section">
        <p className="eyebrow">Role History</p><h2>Your productions and roles</h2>
        <div className="table-list">{assignmentRows.length ? assignmentRows.map((assignment) => (
          <div className="table-row" key={assignment.id}><div><strong>{assignment.project_roles?.name ?? "Role"}</strong><span>{assignment.projects?.title ?? "Production"}{assignment.is_guest_artist ? " · Guest Artist" : ""}</span></div><span>{titleCase(assignment.project_roles?.role_group ?? "role")} · {titleCase(assignment.status)}</span><span>{formatDate(assignment.projects?.starts_on ?? null)}</span></div>
        )) : <p className="muted">No role history is listed yet.</p>}</div>
      </section>

      <div className="grid two workspace-lower">
        <section className="panel"><p className="eyebrow">Accomplishments</p><h2>Recognition on file</h2><div className="compact-list">
          {accomplishmentRows.length ? accomplishmentRows.map((item) => <div className="compact-row" key={item.id}><div><strong>{item.title}</strong><span>{titleCase(item.accomplishment_type)} · {item.issuer || "Issuer not listed"} · {formatDate(item.awarded_on)}</span>{item.description ? <span>{item.description}</span> : null}</div></div>) : <p className="muted">No accomplishments are listed yet.</p>}
        </div></section>
        <section className="panel"><p className="eyebrow">Shared Notes</p><h2>Notes visible to you</h2><div className="compact-list">
          {noteRows.length ? noteRows.map((note) => <div className="compact-row" key={note.id}><div><strong>{note.projects?.title ?? "General profile"}</strong><span>{note.note}</span></div></div>) : <p className="muted">No shared notes are listed.</p>}
        </div><p className="muted">Only notes explicitly marked client-visible appear here. Management-only notes are never sent to this page.</p></section>
      </div>

      <section className="panel workspace-section"><p className="eyebrow">Production Publicity</p><h2>Your show-specific bios</h2><p className="muted">Each production has its own bio. You can edit it until the production closes or Playbill locks the final program copy.</p><div className="compact-list">
        {submissionRows.length ? submissionRows.map((submission) => {
          const settings = settingsByProject.get(submission.project_id);
          const locked = submission.playbill_submission_status === "locked";
          const previewRole = rolesByProject.get(submission.project_id)?.join(", ") || "Production role";
          if (!livePublicityProjects.has(submission.project_id)) return <article className="panel" key={submission.id}>
            <div className="section-heading"><strong>{submission.projects?.title ?? "Production"}</strong><StatusBadge status="locked" label="Historical copy"/></div>
            {submission.bio_required && submission.bio ? <PublicityBioPreview bio={submission.bio} name={submission.credited_name} role={previewRole}/> : <p className="muted">No show bio on file.</p>}
            {submission.headshot_url && <p><a href={submission.headshot_url} target="_blank" rel="noreferrer">Review production headshot</a></p>}
          </article>;
          return <article className="panel" key={submission.id}>
            <div className="section-heading"><div><strong>{submission.projects?.title ?? "Production"}</strong><div className="badge-row">{submission.bio_required ? <><StatusBadge status={submission.status} label={`Your approval: ${formatStatus(submission.status)}`} /><StatusBadge status={submission.playbill_submission_status} context="playbill" label={`Playbill: ${formatStatus(submission.playbill_submission_status)}`} /></> : <StatusBadge status="not_required" label="Bio not required" />}</div></div>{submission.bio_required ? <StatusBadge status={locked ? "locked" : "draft"} context="playbill" label={locked ? "Final & locked" : "Editable show copy"} /> : null}</div>
            {!submission.bio_required ? <><p className="muted">No bio is required for this production. You will not receive its publicity reminders.</p>{!locked ? <form action={setMyProjectBioRequiredAction}><input type="hidden" name="submissionId" value={submission.id}/><input type="hidden" name="bioRequired" value="true"/><button type="submit" className="button secondary">I need a bio for this production</button></form> : null}</> : <>
            <p className="muted">Bio due: {formatDate(settings?.bio_due_on ?? null)} · Headshot due: {formatDate(settings?.headshot_due_on ?? null)}</p>
            <p><strong>Credit:</strong> {submission.credited_name}</p>
            {locked ? <PublicityBioPreview bio={submission.bio} name={submission.credited_name} role={previewRole} /> : <form action={updateMyProjectPublicityBioAction} className="stacked-form">
              <input type="hidden" name="submissionId" value={submission.id} />
              <PublicityBioField name="bio" label={`Bio for ${submission.projects?.title ?? "this production"}`} initialValue={submission.bio} previewName={submission.credited_name} previewRole={previewRole} characterLimit={settings?.bio_character_limit ?? 350} compact draftKey={`project-publicity-bio:${submission.id}`} clearDraftWhenSuccessIncludes="Show-specific bio saved" />
              <button type="submit" className="secondary">Save show-specific bio</button>
            </form>}
            {submission.headshot_url ? <p><a href={submission.headshot_url} target="_blank" rel="noreferrer">Review production headshot</a></p> : <p className="setup-warning">A headshot is still needed. Upload the reusable headshot above.</p>}
            {submission.playbill_review_reason ? <p className="setup-warning">Production management needs to review the Playbill copy before you can submit this bio.</p> :
              !locked && ["draft", "awaiting_person_approval", "changes_requested"].includes(submission.status) ? <form action={approveMyPublicitySubmissionAction}><input type="hidden" name="submissionId" value={submission.id} /><button type="submit">Approve &amp; submit to Playbill</button></form> : null}
            {!locked ? <form action={setMyProjectBioRequiredAction}><input type="hidden" name="submissionId" value={submission.id}/><input type="hidden" name="bioRequired" value="false"/><button type="submit" className="button secondary">No bio needed for this production</button></form> : null}
            {locked ? <p className="muted">This final Playbill copy remains here for historical reference and can no longer be changed.</p> : null}
            </>}
          </article>;
        }) : <p className="muted">No show-specific bio requests have been assigned to you yet.</p>}
      </div></section>
    </div>
  );
}
