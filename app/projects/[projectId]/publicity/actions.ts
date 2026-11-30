"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { publicitySyncFailureStatus, syncApprovedPublicityToPlaybill } from "@/lib/publicity-sync";
import { syncAssignmentToPlaybillAsSystem } from "@/lib/playbill-sync";
import { sendPublicityReminder } from "@/lib/profile-access-links";
import { sanitizeRichText, stripRichTextToPlain } from "@/lib/rich-text";
import { firstAndLastName } from "@/lib/person-display-name";
import { checkPlaybillBio, hasPlaybillApproval } from "@/lib/playbill-bio-reconciliation";

const uuid = z.string().uuid();
const copySchema = z.object({
  projectId: uuid,
  submissionId: uuid,
  creditedName: z.string().trim().min(1, "Credited name is required.").max(180),
  bio: z.string().trim().max(20000),
  headshotUrl: z.union([z.string().trim().url("Enter a complete headshot URL."), z.literal("")])
});

function path(projectId: string, kind: "error" | "success", message: string) {
  return `/projects/${projectId}/publicity?${kind}=${encodeURIComponent(message)}`;
}

async function requirePublicityManager(projectId: string) {
  const supabase = await createSupabaseServerClient();
  const [{ data: projectAllowed }, { data: appAllowed }] = await Promise.all([
    supabase.rpc("has_project_role", { target_project_id: projectId, allowed_roles: ["project_manager", "producer", "department_head", "staff"] }),
    supabase.rpc("has_app_role", { allowed_roles: ["admin", "producer"] })
  ]);
  if (!projectAllowed && !appAllowed) throw new Error("You do not have permission to manage publicity for this project.");
}

function values(formData: FormData) {
  return {
    projectId: String(formData.get("projectId") ?? ""),
    submissionId: String(formData.get("submissionId") ?? ""),
    creditedName: String(formData.get("creditedName") ?? ""),
    bio: String(formData.get("bio") ?? ""),
    headshotUrl: String(formData.get("headshotUrl") ?? "").trim()
  };
}

const creditedNameForProfile=firstAndLastName;

export async function prepareProjectPublicityAction(formData: FormData) {
  await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  await requirePublicityManager(projectId);
  const supabase = await createSupabaseServerClient();
  const { data: assignments, error } = await supabase
    .from("role_assignments")
    .select("id, person_id, people(full_name, first_name, last_name, preferred_name, publicity_bio, publicity_headshot_url, publicity_profile_version)")
    .eq("project_id", projectId)
    .not("status", "in", "(declined,withdrawn)");
  if (error) redirect(path(projectId, "error", error.message));

  const rowsByPerson = new Map<string, Record<string, unknown>>();
  for (const assignment of assignments ?? []) {
    const person = assignment.people as unknown as { full_name: string; first_name: string; last_name: string; preferred_name: string; publicity_bio: string; publicity_headshot_url: string; publicity_profile_version: number } | null;
    rowsByPerson.set(String(assignment.person_id), {
      project_id: projectId,
      person_id: assignment.person_id,
      credited_name: person ? creditedNameForProfile(person) : "",
      bio: person?.publicity_bio ?? "",
      headshot_url: person?.publicity_headshot_url ?? "",
      source_profile_version: Number(person?.publicity_profile_version ?? 1),
      status: "draft",
      playbill_sync_status: "not_ready"
    });
  }
  const rows = [...rowsByPerson.values()];
  if (rows.length) {
    const { error: upsertError } = await supabase.from("project_publicity_submissions").upsert(rows, { onConflict: "project_id,person_id", ignoreDuplicates: true });
    if (upsertError) redirect(path(projectId, "error", upsertError.message));
  }

  let repairedAssignments = 0;
  const repairWarnings: string[] = [];
  for (const assignment of assignments ?? []) {
    try {
      const result = await syncAssignmentToPlaybillAsSystem(projectId, String(assignment.id));
      if (result) repairedAssignments += 1;
    } catch (syncError) {
      const message = syncError instanceof Error ? syncError.message : "Playbill assignment sync failed.";
      repairWarnings.push(message);
      await supabase.from("role_assignments").update({
        playbill_sync_status: "failed",
        sync_notes: message
      }).eq("project_id", projectId).eq("id", assignment.id);
    }
  }

  revalidatePath(`/projects/${projectId}/publicity`);
  const warning = repairWarnings.length
    ? ` ${repairWarnings.length} Playbill assignment${repairWarnings.length === 1 ? "" : "s"} still need attention.`
    : "";
  redirect(path(
    projectId,
    repairWarnings.length ? "error" : "success",
    `Prepared ${rows.length} production cop${rows.length === 1 ? "y" : "ies"} and repaired ${repairedAssignments} Playbill assignment${repairedAssignments === 1 ? "" : "s"}. Existing edits were preserved.${warning}`
  ));
}

export async function saveProjectPublicityCopyAction(formData: FormData) {
  await requireUser();
  const parsed = copySchema.safeParse(values(formData));
  if (!parsed.success) {
    const projectId = String(formData.get("projectId") ?? "");
    redirect(path(projectId, "error", parsed.error.issues[0]?.message ?? "Invalid publicity copy."));
  }
  const supabase = await createSupabaseServerClient();
  const cleanBio = sanitizeRichText(parsed.data.bio);
  if (cleanBio.length > 12000) redirect(path(parsed.data.projectId, "error", "This formatted production bio is too long."));
  const [{ data: existing }, { data: publicitySettings }] = await Promise.all([
    supabase.from("project_publicity_submissions").select("playbill_submission_status").eq("id", parsed.data.submissionId).eq("project_id", parsed.data.projectId).maybeSingle(),
    supabase.from("project_publicity_settings").select("bio_character_limit").eq("project_id", parsed.data.projectId).maybeSingle()
  ]);
  if (existing?.playbill_submission_status === "locked") redirect(path(parsed.data.projectId, "error", "This copy is locked in Playbill and is read-only."));
  const bioLimit = Number(publicitySettings?.bio_character_limit ?? 350);
  if (stripRichTextToPlain(cleanBio).length > bioLimit) redirect(path(parsed.data.projectId, "error", `This production limits bios to ${bioLimit} visible characters.`));
  const { error } = await supabase.from("project_publicity_submissions").update({
    credited_name: parsed.data.creditedName,
    bio: cleanBio,
    headshot_url: parsed.data.headshotUrl,
    status: "draft",
    person_approved_at: null,
    person_approved_by: null,
    editorial_approved_at: null,
    editorial_approved_by: null,
    playbill_sync_status: "not_ready",
    playbill_sync_error: ""
  }).eq("id", parsed.data.submissionId).eq("project_id", parsed.data.projectId);
  if (error) redirect(path(parsed.data.projectId, "error", error.message));
  revalidatePath(`/projects/${parsed.data.projectId}/publicity`);
  redirect(path(parsed.data.projectId, "success", "Production copy saved. Prior approvals were cleared because the copy changed."));
}

export async function refreshPublicityFromProfileAction(formData: FormData) {
  await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const submissionId = uuid.parse(String(formData.get("submissionId") ?? ""));
  const supabase = await createSupabaseServerClient();
  const { data: submission, error } = await supabase.from("project_publicity_submissions").select("person_id").eq("id", submissionId).eq("project_id", projectId).maybeSingle();
  if (error || !submission) redirect(path(projectId, "error", error?.message ?? "Submission not found."));
  const { data: person, error: personError } = await supabase.from("people").select("full_name, first_name, last_name, preferred_name, publicity_bio, publicity_headshot_url, publicity_profile_version").eq("id", submission.person_id).maybeSingle();
  if (personError || !person) redirect(path(projectId, "error", personError?.message ?? "Person not found."));
  const { error: updateError } = await supabase.from("project_publicity_submissions").update({
    credited_name: creditedNameForProfile(person),
    bio: person.publicity_bio,
    headshot_url: person.publicity_headshot_url,
    source_profile_version: person.publicity_profile_version,
    status: "draft",
    person_approved_at: null,
    person_approved_by: null,
    editorial_approved_at: null,
    editorial_approved_by: null,
    playbill_sync_status: "not_ready",
    playbill_sync_error: ""
  }).eq("id", submissionId);
  if (updateError) redirect(path(projectId, "error", updateError.message));
  revalidatePath(`/projects/${projectId}/publicity`);
  redirect(path(projectId, "success", "Refreshed from the reusable profile. This production copy must be approved again."));
}

export async function requestPublicityApprovalAction(formData: FormData) {
  const user = await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const submissionId = uuid.parse(String(formData.get("submissionId") ?? ""));
  try { await requirePublicityManager(projectId); }
  catch (error) { redirect(path(projectId, "error", error instanceof Error ? error.message : "Permission denied.")); }
  const supabase = await createSupabaseServerClient();
  const { data: before, error: readError } = await supabase.from("project_publicity_submissions")
    .select("person_id,status,bio,bio_required,playbill_submission_status")
    .eq("id", submissionId).eq("project_id", projectId).maybeSingle();
  if (readError || !before) redirect(path(projectId, "error", readError?.message ?? "Publicity record not found."));
  if (before.bio_required === false) redirect(path(projectId, "error", "Restore the bio requirement before requesting approval."));
  const checked = await checkPlaybillBio(submissionId).catch(() => null);
  if (!checked || ["review","missing_person_link"].includes(checked.state)) {
    revalidatePath(`/projects/${projectId}/publicity`);
    redirect(path(projectId, "error", checked?.reason || "Playbill couldn’t be checked. No approval request was sent."));
  }
  if (["inactive","not_required","missing"].includes(checked.state)) redirect(path(projectId, "error", "This record does not accept new approval requests."));
  if (hasPlaybillApproval(checked) || checked.production_status === "person_approved") {
    revalidatePath(`/projects/${projectId}/publicity`);
    revalidatePath("/dashboard");
    redirect(path(projectId, "success", "The existing Playbill status was reconciled. No approval email was sent."));
  }
  const { data: latest } = await supabase.from("project_publicity_submissions")
    .select("status,bio,updated_at,playbill_submission_status,bio_required")
    .eq("id", submissionId).eq("project_id", projectId).maybeSingle();
  if (!latest || !latest.bio_required || !["draft","awaiting_person_approval","changes_requested"].includes(latest.status) || latest.playbill_submission_status === "locked") {
    redirect(path(projectId, "error", "This copy is no longer waiting for person approval."));
  }
  if (!stripRichTextToPlain(String(latest.bio ?? ""))) redirect(path(projectId, "error", "Add or refresh the production bio before requesting the person's approval."));
  const { data: requested, error } = await supabase.from("project_publicity_submissions")
    .update({ status: "awaiting_person_approval", person_approved_at: null, person_approved_by: null, editorial_approved_at: null, editorial_approved_by: null })
    .eq("id", submissionId).eq("project_id", projectId)
    .eq("updated_at", latest.updated_at)
    .select("updated_at").maybeSingle();
  if (error || !requested) redirect(path(projectId, "error", error?.message ?? "Approval request could not be saved."));
  let deliveredTo = "";
  try {
    const delivery = await sendPublicityReminder(String(before.person_id), projectId, user.id, {
      mode: "approval_request",
      idempotencyKey: `publicity-approval-request-${submissionId}-${requested.updated_at}`
    });
    deliveredTo = delivery.email;
  } catch (sendError) {
    if (latest.status !== "awaiting_person_approval") {
      await supabase.from("project_publicity_submissions").update({ status: latest.status }).eq("id", submissionId).eq("project_id", projectId).eq("updated_at", requested.updated_at);
    }
    redirect(path(projectId, "error", `Approval request was not sent: ${sendError instanceof Error ? sendError.message : "Unknown email error."}`));
  }
  revalidatePath(`/projects/${projectId}/publicity`);
  redirect(path(projectId, "success", `Approval request sent through Siena Gmail to ${deliveredTo}.`));
}

export async function checkProjectPublicitySyncAction(projectId: string, submissionId: string) {
  await requireUser();
  if (!uuid.safeParse(projectId).success || !uuid.safeParse(submissionId).success) return { error: "Invalid publicity record." };
  try {
    await requirePublicityManager(projectId);
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.from("project_publicity_submissions").select("id")
      .eq("project_id", projectId).eq("id", submissionId).maybeSingle();
    if (error || !data) return { error: "Publicity record not found." };
    const result = await checkPlaybillBio(submissionId, true);
    revalidatePath(`/projects/${projectId}/publicity`);
    revalidatePath("/dashboard");
    revalidatePath("/my-profile");
    return { result };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Playbill couldn’t be checked." };
  }
}

export async function approveAndSyncPublicityAction(formData: FormData) {
  const user = await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const submissionId = uuid.parse(String(formData.get("submissionId") ?? ""));
  const supabase = await createSupabaseServerClient();
  const { data: approvedRow, error } = await supabase.from("project_publicity_submissions").update({ status: "approved", editorial_approved_at: new Date().toISOString(), editorial_approved_by: user.id, playbill_sync_status: "pending", playbill_sync_error: "" }).eq("id", submissionId).eq("project_id", projectId).eq("status", "person_approved").select("id").maybeSingle();
  if (error || !approvedRow) redirect(path(projectId, "error", error?.message ?? "The person must approve this production copy first."));
  try {
    await syncApprovedPublicityToPlaybill(submissionId);
  } catch (syncError) {
    const message = syncError instanceof Error ? syncError.message : "Unknown Playbill error.";
    await supabase.from("project_publicity_submissions").update({ playbill_sync_status: publicitySyncFailureStatus(syncError), playbill_sync_error: message }).eq("id", submissionId);
    revalidatePath(`/projects/${projectId}/publicity`);
    redirect(path(projectId, "error", `Production copy approved, but Playbill sync failed: ${message}`));
  }
  revalidatePath(`/projects/${projectId}/publicity`);
  redirect(path(projectId, "success", "Approved production copy sent to Playbill for final editorial review."));
}

export async function retryPublicitySyncAction(formData: FormData) {
  await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const submissionId = uuid.parse(String(formData.get("submissionId") ?? ""));
  await requirePublicityManager(projectId);
  const manager = await createSupabaseServerClient();
  const { data: record } = await manager.from("project_publicity_submissions").select("id").eq("project_id", projectId).eq("id", submissionId).maybeSingle();
  if (!record) redirect(path(projectId, "error", "Publicity record not found."));
  let direction;
  try {
    direction = (await syncApprovedPublicityToPlaybill(submissionId)).direction;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown Playbill error.";
    const supabase = await createSupabaseServerClient();
    await supabase.from("project_publicity_submissions").update({ playbill_sync_status: publicitySyncFailureStatus(error), playbill_sync_error: message }).eq("id", submissionId);
    redirect(path(projectId, "error", message));
  }
  revalidatePath(`/projects/${projectId}/publicity`);
  redirect(path(projectId, "success", direction === "from_playbill" ? "Existing Playbill copy and status reconciled without resubmitting." : "Approved copy sent to Playbill."));
}

export async function savePublicitySettingsAction(formData: FormData) {
  await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const dateValue = (name: string) => {
    const raw = String(formData.get(name) ?? "").trim();
    return raw || null;
  };
  const supabase = await createSupabaseServerClient();
  const bioLimit = z.coerce.number().int().min(50, "The bio limit must be at least 50 characters.").max(5000, "The bio limit cannot exceed 5,000 characters.")
    .safeParse(formData.get("bioCharacterLimit"));
  if (!bioLimit.success) redirect(path(projectId, "error", bioLimit.error.issues[0]?.message ?? "Enter a valid bio character limit."));
  const cadenceDays = z.coerce.number().int().min(1).max(30).safeParse(formData.get("reminderCadenceDays"));
  if (!cadenceDays.success) redirect(path(projectId, "error", "Reminder cadence must be between 1 and 30 days."));
  const dueSoonDays = z.coerce.number().int().min(1).max(30).safeParse(formData.get("reminderDueSoonDays"));
  if (!dueSoonDays.success) redirect(path(projectId, "error", "Due-soon window must be between 1 and 30 days."));
  const { error } = await supabase.from("project_publicity_settings").upsert({
    project_id: projectId,
    bio_due_on: dateValue("bioDueOn"),
    headshot_due_on: dateValue("headshotDueOn"),
    bio_character_limit: bioLimit.data,
    reminders_enabled: formData.get("remindersEnabled") === "on",
    reminder_automation_enabled: formData.get("reminderAutomationEnabled") === "on",
    reminder_cadence_days: cadenceDays.data,
    reminder_due_soon_days: dueSoonDays.data,
    reminder_send_last_day: formData.get("reminderSendLastDay") === "on"
  }, { onConflict: "project_id" });
  if (error) redirect(path(projectId, "error", error.message));
  revalidatePath(`/projects/${projectId}/publicity`);
  revalidatePath(`/projects/${projectId}/overview`);
  revalidatePath("/my-profile");
  redirect(path(projectId, "success", "Publicity deadlines and reminder settings saved."));
}

export async function setBioRequiredAction(formData: FormData) {
  await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const submissionId = uuid.parse(String(formData.get("submissionId") ?? ""));
  const bioRequired = String(formData.get("bioRequired") ?? "true") === "true";
  try { await requirePublicityManager(projectId); }
  catch (error) { redirect(path(projectId, "error", error instanceof Error ? error.message : "Permission denied.")); }
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("project_publicity_submissions")
    .update({ bio_required: bioRequired })
    .eq("id", submissionId)
    .eq("project_id", projectId);
  if (error) redirect(path(projectId, "error", error.message));
  revalidatePath(`/projects/${projectId}/publicity`);
  revalidatePath("/my-profile");
  redirect(path(projectId, "success", bioRequired
    ? "Bio requirement restored. This person will appear in outstanding publicity and reminders when action is needed."
    : "Marked bio not required. This person is excluded from outstanding publicity and reminders."));
}

export async function sendPublicityReminderAction(formData: FormData) {
  const user = await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const personId = uuid.parse(String(formData.get("personId") ?? ""));
  try { await requirePublicityManager(projectId); }
  catch (error) { redirect(path(projectId, "error", error instanceof Error ? error.message : "Permission denied.")); }
  let email = "";
  let failure = "";
  try { email = (await sendPublicityReminder(personId, projectId, user.id)).email; }
  catch (error) { failure = error instanceof Error ? error.message : "Reminder could not be sent."; }
  if (failure) redirect(path(projectId, "error", failure));
  revalidatePath(`/projects/${projectId}/publicity`);
  redirect(path(projectId, "success", `Reminder sent to ${email}.`));
}

export async function sendBulkPublicityRemindersAction(formData: FormData) {
  const user = await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  try { await requirePublicityManager(projectId); }
  catch (error) { redirect(path(projectId, "error", error instanceof Error ? error.message : "Permission denied.")); }
  const personIds = [...new Set(formData.getAll("personId").map(String))].filter((value) => uuid.safeParse(value).success);
  if (!personIds.length) redirect(path(projectId, "error", "Select at least one person."));
  const failures: string[] = [];
  let sent = 0;
  for (const personId of personIds) {
    try {
      await sendPublicityReminder(personId, projectId, user.id);
      sent += 1;
    } catch (error) {
      failures.push(error instanceof Error ? error.message : "Unknown reminder error.");
    }
  }
  revalidatePath(`/projects/${projectId}/publicity`);
  if (failures.length) redirect(path(projectId, "error", `${sent} reminder${sent === 1 ? "" : "s"} sent; ${failures.length} failed. ${failures[0]}`));
  redirect(path(projectId, "success", `${sent} reminder${sent === 1 ? "" : "s"} sent.`));
}
