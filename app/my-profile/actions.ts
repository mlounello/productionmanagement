"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseConfirmedProductionName } from "@/lib/production-name-input";
import { requireUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { SITE_URL } from "@/lib/config";
import { publicitySyncFailureStatus, syncApprovedPublicityToPlaybill } from "@/lib/publicity-sync";
import { sanitizeRichText, stripRichTextToPlain } from "@/lib/rich-text";
import { notifyProjectManagers } from "@/lib/project-admin-notifications";
import { acceptsProjectOperations } from "@/lib/project-lifecycle-server";
import { checkPlaybillBio, hasPlaybillApproval } from "@/lib/playbill-bio-reconciliation";

const profileSchema = z.object({
  personId: z.string().uuid(),
  pronouns: z.string().trim().max(80).optional(),
  vendorNumber: z.string().trim().max(40).optional(),
  phone: z.string().trim().max(40).optional(),
  bio: z.string().trim().max(5000).optional(), vocalRange:z.string().trim().max(120),instruments:z.string().trim().max(4000),specialSkills:z.string().trim().max(4000),performanceExperience:z.string().trim().max(8000),technicalExperience:z.string().trim().max(8000),certificationsTraining:z.string().trim().max(4000),danceExperience:z.string().trim().max(4000),performanceInterests:z.string().max(4000),technicalInterests:z.string().max(4000),danceStyles:z.string().max(4000)
});

function optional(formData: FormData, name: string) {
  const value = String(formData.get(name) ?? "").trim();
  return value || undefined;
}

export async function connectMyProfileAction() {
  await requireUser();
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("claim_my_person_profile");
  if (error) redirect(`/my-profile?error=${encodeURIComponent(error.message)}`);
  revalidatePath("/my-profile");
  redirect("/my-profile?success=Your%20profile%20is%20connected.");
}

export async function confirmMyProductionNameAction(data: FormData) {
  await requireUser();
  const name = parseConfirmedProductionName(data);
  const person = z.string().uuid().safeParse(data.get("personId"));
  if (!name.success || !person.success) {
    const message = !name.success ? name.error.issues[0].message : "Your profile could not be found.";
    redirect(`/my-profile?error=${encodeURIComponent(message)}#production-name`);
  }
  const supabase = await createSupabaseServerClient();
  const {error} = await supabase.rpc("confirm_my_production_name",{
    target_person:person.data,first_given:name.data.first,last_given:name.data.last,
  });
  if (error) redirect(`/my-profile?error=${encodeURIComponent("Your production name could not be confirmed.")}#production-name`);
  revalidatePath("/my-profile");
  redirect("/my-profile?success=Your%20production%20name%20is%20confirmed.#production-name");
}

export async function updateMyPublicityProfileAction(formData: FormData) {
  const user = await requireUser();
  const parsed = profileSchema.safeParse({
    personId: String(formData.get("personId") ?? ""),
    pronouns: optional(formData, "pronouns"),
    vendorNumber: optional(formData, "vendorNumber"),
    phone: optional(formData, "phone"),
    bio: optional(formData, "bio"),vocalRange:String(formData.get("vocalRange")??""),instruments:String(formData.get("instruments")??""),specialSkills:String(formData.get("specialSkills")??""),performanceExperience:String(formData.get("performanceExperience")??""),technicalExperience:String(formData.get("technicalExperience")??""),certificationsTraining:String(formData.get("certificationsTraining")??""),danceExperience:String(formData.get("danceExperience")??""),performanceInterests:String(formData.get("performanceInterests")??""),technicalInterests:String(formData.get("technicalInterests")??""),danceStyles:String(formData.get("danceStyles")??"")
  });
  if (!parsed.success) redirect(`/my-profile?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Invalid profile.")}`);
  const cleanBio = sanitizeRichText(parsed.data.bio ?? "");
  if (stripRichTextToPlain(cleanBio).length > 350) {
    redirect("/my-profile?error=Your%20reusable%20bio%20must%20be%20350%20visible%20characters%20or%20fewer.");
  }

  const supabase = await createSupabaseServerClient();
  const { data: person, error: personError } = await supabase
    .from("people")
    .select("id, publicity_profile_version")
    .eq("id", parsed.data.personId)
    .eq("auth_user_id", user.id)
    .maybeSingle();
  if (personError || !person) redirect(`/my-profile?error=${encodeURIComponent(personError?.message ?? "Profile not found.")}`);

  const { error } = await supabase.rpc("update_my_profile_contact", {
    new_pronouns: parsed.data.pronouns ?? "",
    new_vendor_number: parsed.data.vendorNumber ?? "",
    new_phone: parsed.data.phone ?? "",
    new_publicity_bio: cleanBio
  });
  if (error) redirect(`/my-profile?error=${encodeURIComponent(error.message)}`);
  const { data: inheritedCopies } = await supabase
    .from("project_publicity_submissions")
    .select("id, project_id, status, source_profile_version, playbill_sync_status")
    .eq("person_id", person.id)
    .gt("source_profile_version", Number(person.publicity_profile_version ?? 1))
    .eq("status", "person_approved")
    .eq("playbill_sync_status", "pending");
  const syncWarnings: string[] = [];
  let syncedCopies = 0;
  for (const copy of inheritedCopies ?? []) {
    if (!await acceptsProjectOperations(copy.project_id)) continue;
    try {
      await syncApprovedPublicityToPlaybill(String(copy.id));
      syncedCopies += 1;
      revalidatePath(`/projects/${copy.project_id}/publicity`);
    } catch (syncError) {
      syncWarnings.push(syncError instanceof Error ? syncError.message : "Unknown Playbill sync error.");
    }
  }
  const list=(value:string)=>value.split(",").map((item)=>item.trim()).filter(Boolean);
  const {error:enrichmentError}=await supabase.rpc("update_my_profile_enrichment",{new_performance_interests:list(parsed.data.performanceInterests),new_technical_interests:list(parsed.data.technicalInterests),new_vocal_range:parsed.data.vocalRange,new_instruments:parsed.data.instruments,new_special_skills:parsed.data.specialSkills,new_performance_experience:parsed.data.performanceExperience,new_technical_experience:parsed.data.technicalExperience,new_certifications_training:parsed.data.certificationsTraining,new_dance_styles:list(parsed.data.danceStyles),new_dance_experience:parsed.data.danceExperience});
  if(enrichmentError)redirect(`/my-profile?error=${encodeURIComponent(`Basic profile saved, but interests and experience failed: ${enrichmentError.message}`)}`);

  revalidatePath("/my-profile");
  revalidatePath(`/people/${parsed.data.personId}`);
  if (syncWarnings.length) {
    redirect(`/my-profile?error=${encodeURIComponent(`Profile saved, but ${syncWarnings.length} inherited show bio sync${syncWarnings.length === 1 ? "" : "s"} will retry automatically: ${syncWarnings[0]}`)}`);
  }
  const syncMessage = syncedCopies
    ? ` ${syncedCopies} inherited show bio${syncedCopies === 1 ? " was" : "s were"} updated and resubmitted to Playbill.`
    : "";
  redirect(`/my-profile?success=${encodeURIComponent(`Profile saved.${syncMessage} Existing customized show-specific bios were preserved.`)}`);
}

export async function requestMyEmailChangeAction(formData: FormData) {
  await requireUser();
  const parsed = z.string().trim().toLowerCase().email("Enter a valid email.").safeParse(String(formData.get("email") ?? ""));
  if (!parsed.success) redirect(`/my-profile?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Enter a valid email.")}`);
  const email = parsed.data;
  const supabase = await createSupabaseServerClient();
  const next = encodeURIComponent("/my-profile");
  const { error } = await supabase.auth.updateUser(
    { email },
    { emailRedirectTo: `${SITE_URL}/auth/callback?next=${next}` }
  );
  if (error) redirect(`/my-profile?error=${encodeURIComponent(error.message)}`);
  redirect(`/my-profile?success=${encodeURIComponent(`Check ${email} to confirm the change. Your profile email updates only after verification.`)}`);
}

export async function approveMyPublicitySubmissionAction(formData: FormData) {
  const user = await requireUser();
  const submissionId = z.string().uuid().parse(String(formData.get("submissionId") ?? ""));
  const supabase = await createSupabaseServerClient();
  const { data: submission, error: readError } = await supabase
    .from("project_publicity_submissions")
    .select("id, project_id, person_id, status, bio, bio_required")
    .eq("id", submissionId)
    .maybeSingle();
  if (readError || !submission) redirect(`/my-profile?error=${encodeURIComponent(readError?.message ?? "Submission not found.")}`);

  const { data: person } = await supabase.from("people").select("id").eq("id", submission.person_id).eq("auth_user_id", user.id).maybeSingle();
  if (!person) redirect("/my-profile?error=That%20submission%20does%20not%20belong%20to%20you.");
  if (!await acceptsProjectOperations(submission.project_id)) redirect("/my-profile?error=Publicity%20is%20closed%20for%20this%20production.");
  const currentBio = await checkPlaybillBio(submissionId).catch(() => null);
  if (!currentBio || currentBio.state === "review") redirect(`/my-profile?error=${encodeURIComponent("Production management needs to review this bio before it can be submitted.")}`);
  if (hasPlaybillApproval(currentBio) || currentBio.production_status === "person_approved") {
    revalidatePath("/my-profile");
    redirect("/my-profile?success=Your%20existing%20Playbill%20submission%20is%20already%20on%20file.");
  }
  if (currentBio.state === "imported") {
    revalidatePath("/my-profile");
    redirect("/my-profile?success=A%20newer%20copy%20came%20from%20Playbill.%20Review%20it%20before%20approving.");
  }
  if (!['draft', 'awaiting_person_approval', 'changes_requested'].includes(String(submission.status))) {
    redirect("/my-profile?error=This%20production%20copy%20is%20not%20awaiting%20your%20approval.");
  }
  if (submission.bio_required === false) {
    redirect("/my-profile?error=This%20production%20is%20currently%20marked%20as%20not%20requiring%20a%20bio.%20Restore%20the%20bio%20requirement%20before%20submitting.");
  }
  const { data: publicitySettings } = await supabase.from("project_publicity_settings")
    .select("bio_character_limit").eq("project_id", submission.project_id).maybeSingle();
  const bioLimit = Number(publicitySettings?.bio_character_limit ?? 350);
  const visibleBio = stripRichTextToPlain(String(submission.bio ?? ""));
  if (!visibleBio) {
    redirect("/my-profile?error=Add%20and%20save%20your%20show-specific%20bio%20before%20approving%20it.");
  }
  if (visibleBio.length > bioLimit) {
    redirect(`/my-profile?error=${encodeURIComponent(`Shorten this show-specific bio to ${bioLimit} characters before approving it.`)}`);
  }

  const { error } = await supabase.rpc("approve_my_project_publicity", { target_submission_id: submissionId });
  if (error) redirect(`/my-profile?error=${encodeURIComponent(error.message)}`);
  let syncWarning = "";
  let direction;
  try {
    direction = (await syncApprovedPublicityToPlaybill(submissionId)).direction;
  } catch (syncError) {
    syncWarning = syncError instanceof Error ? syncError.message : "Unknown Playbill sync error.";
    await supabase.from("project_publicity_submissions").update({
      playbill_sync_status: publicitySyncFailureStatus(syncError), playbill_sync_error: syncWarning
    }).eq("id", submissionId);
  }

  if (direction !== "from_playbill") try {
    const [{ data: approvingPerson }, { data: approvedSubmission }] = await Promise.all([
      supabase.from("people").select("full_name").eq("id", submission.person_id).maybeSingle(),
      supabase.from("project_publicity_submissions").select("person_approved_at").eq("id", submissionId).maybeSingle()
    ]);
    await notifyProjectManagers({
      projectId: String(submission.project_id),
      subject: syncWarning
        ? `Bio approved; Playbill needs attention: ${approvingPerson?.full_name ?? "Production participant"}`
        : `Bio ready for editorial review: ${approvingPerson?.full_name ?? "Production participant"}`,
      heading: syncWarning ? "A bio needs sync attention" : "A bio is ready for review",
      message: syncWarning
        ? `${approvingPerson?.full_name ?? "A production participant"} approved a saved production bio, but Playbill could not receive it yet: ${syncWarning}`
        : `${approvingPerson?.full_name ?? "A production participant"} approved their saved production bio. It was submitted to Playbill and is waiting for final editorial approval.`,
      actionLabel: "Review publicity",
      actionPath: `/projects/${submission.project_id}/publicity`,
      idempotencyKey: `publicity-admin-approved-${submissionId}-${approvedSubmission?.person_approved_at ?? "current"}`
    });
  } catch {}

  revalidatePath("/my-profile");
  revalidatePath(`/projects/${submission.project_id}/publicity`);
  if (syncWarning) {
    redirect(`/my-profile?error=${encodeURIComponent(`Your copy was approved, but Playbill could not receive it yet: ${syncWarning}`)}`);
  }
  if (direction === "from_playbill") redirect("/my-profile?success=Your%20existing%20Playbill%20copy%20was%20reconciled.");
  redirect("/my-profile?success=Approved%20and%20submitted%20to%20Playbill%20for%20editorial%20review.");
}

export async function updateMyProjectPublicityBioAction(formData: FormData) {
  await requireUser();
  const submissionId = z.string().uuid().parse(String(formData.get("submissionId") ?? ""));
  const rawBio = z.string().trim().max(20000, "This production bio is too long.").parse(String(formData.get("bio") ?? ""));
  const bio = sanitizeRichText(rawBio);
  if (bio.length > 12000) redirect("/my-profile?error=This%20formatted%20production%20bio%20is%20too%20long.");
  const supabase = await createSupabaseServerClient();
  const { data: before, error: readError } = await supabase.from("project_publicity_submissions")
    .select("id, project_id, status, playbill_submission_status")
    .eq("id", submissionId)
    .maybeSingle();
  if (readError || !before) redirect(`/my-profile?error=${encodeURIComponent(readError?.message ?? "Production publicity record not found.")}`);
  if (!await acceptsProjectOperations(before.project_id)) redirect("/my-profile?error=Publicity%20is%20closed%20for%20this%20production.");
  if (before.playbill_submission_status === "locked") redirect("/my-profile?error=This%20Playbill%20submission%20is%20locked.");
  const { data: publicitySettings } = await supabase.from("project_publicity_settings")
    .select("bio_character_limit").eq("project_id", before.project_id).maybeSingle();
  const bioLimit = Number(publicitySettings?.bio_character_limit ?? 350);
  if (stripRichTextToPlain(bio).length > bioLimit) {
    redirect(`/my-profile?error=${encodeURIComponent(`This production limits bios to ${bioLimit} visible characters.`)}`);
  }

  const { error } = await supabase.rpc("update_my_project_publicity_bio", {
    target_submission_id: submissionId,
    new_bio: bio
  });
  if (error) redirect(`/my-profile?error=${encodeURIComponent(error.message)}`);

  let message = "Show-specific bio saved.";
  if (["person_approved", "approved"].includes(String(before.status))) {
    try {
      await syncApprovedPublicityToPlaybill(submissionId);
      message = "Show-specific bio saved and resubmitted to Playbill.";
    } catch (syncError) {
      const warning = syncError instanceof Error ? syncError.message : "Unknown Playbill sync error.";
      await supabase.from("project_publicity_submissions").update({ playbill_sync_status: publicitySyncFailureStatus(syncError), playbill_sync_error: warning }).eq("id", submissionId);
      redirect(`/my-profile?error=${encodeURIComponent(`Bio saved, but Playbill sync failed: ${warning}`)}`);
    }
  }
  revalidatePath("/my-profile");
  revalidatePath(`/projects/${before.project_id}/publicity`);
  redirect(`/my-profile?success=${encodeURIComponent(message)}`);
}

export async function setMyProjectBioRequiredAction(formData: FormData) {
  await requireUser();
  const submissionId = z.string().uuid().parse(String(formData.get("submissionId") ?? ""));
  const bioRequired = String(formData.get("bioRequired") ?? "true") === "true";
  const supabase = await createSupabaseServerClient();
  const { data: submission, error: readError } = await supabase
    .from("project_publicity_submissions")
    .select("project_id, playbill_submission_status")
    .eq("id", submissionId)
    .maybeSingle();
  if (readError || !submission) {
    redirect(`/my-profile?error=${encodeURIComponent(readError?.message ?? "Production publicity record not found.")}`);
  }
  if (submission.playbill_submission_status === "locked") {
    redirect("/my-profile?error=This%20final%20Playbill%20record%20is%20locked.");
  }
  if (!await acceptsProjectOperations(submission.project_id)) redirect("/my-profile?error=Publicity%20is%20closed%20for%20this%20production.");
  const { error } = await supabase.rpc("set_my_project_publicity_requirement", {
    target_submission_id: submissionId,
    new_bio_required: bioRequired
  });
  if (error) redirect(`/my-profile?error=${encodeURIComponent(error.message)}`);
  revalidatePath("/my-profile");
  revalidatePath(`/projects/${submission.project_id}/publicity`);
  redirect(`/my-profile?success=${encodeURIComponent(bioRequired
    ? "This production now requires your bio again."
    : "Marked no bio needed for this production. You will not receive its publicity reminders.")}`);
}
