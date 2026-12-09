"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { communicationTypes, communicationTypeLabel, communicationVariables, renderCommunication, selectCommunicationCandidates, type AudienceSelection, type CommunicationCandidate } from "@/lib/communications";
import { sendHtmlEmail, sendHtmlEmailBatch } from "@/lib/outbound-email";
import { acceptsProjectOperations } from "@/lib/project-lifecycle-server";
import { createHash } from "node:crypto";
import { sanitizeRichText, stripRichTextToPlain } from "@/lib/rich-text";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { applicantPersonalMessageHtml } from "@/lib/applicant-personal-message";
import { syncSingleGroupCallbackCalendar } from "@/lib/audition-calendar-sync";

const uuid = z.string().uuid();
const typeSchema = z.enum(communicationTypes);

function route(projectId: string, kind: "success" | "error", message: string, campaignId?: string) {
  const params = new URLSearchParams({ [kind]: message });
  if (campaignId) params.set("campaign", campaignId);
  return `/projects/${projectId}/communications?${params}`;
}

function directorCampaignRoute(projectId:string,kind:"success"|"error",message:string,campaignId?:string) {
  const params=new URLSearchParams({step:campaignId||kind==="success"?"review":"invitations",[kind]:message});
  if(campaignId)params.set("campaign",campaignId);
  return `/projects/${projectId}/auditions/control?${params}`;
}

async function requireCommunicationManager(projectId: string) {
  const supabase = await createSupabaseServerClient();
  const [{ data: projectAllowed }, { data: appAllowed }] = await Promise.all([
    supabase.rpc("has_project_role", { target_project_id: projectId, allowed_roles: ["project_manager", "producer", "department_head", "staff"] }),
    supabase.rpc("has_app_role", { allowed_roles: ["admin", "producer"] }),
  ]);
  if (!projectAllowed && !appAllowed) throw new Error("You do not have permission to manage project communications.");
}

async function loadCandidates(projectId: string) {
  const supabase = await createSupabaseServerClient();
  const [{ data: assignments, error: assignmentError }, { data: auditions, error: auditionError }] = await Promise.all([
    supabase.from("role_assignments").select("id, person_id, status, people(full_name, preferred_name, email), project_roles(name, role_group)").eq("project_id", projectId).not("status", "in", "(declined,withdrawn)"),
    supabase.from("audition_submissions").select("id, person_id, audition_status, applicant_email, callback_status, room_recommendation, people(full_name, preferred_name, email), audition_reviews(recommendation)").eq("project_id", projectId).not("status", "eq", "cancelled").is("cancelled_at",null),
  ]);
  if (assignmentError || auditionError) throw new Error(assignmentError?.message || auditionError?.message || "Could not load recipients.");
  const candidates: CommunicationCandidate[] = [];
  for (const row of assignments ?? []) {
    const person = row.people as unknown as { full_name: string; preferred_name: string; email: string } | null;
    const role = row.project_roles as unknown as { name: string; role_group: string } | null;
    candidates.push({ personId: String(row.person_id), assignmentId: String(row.id), email: person?.email ?? "", fullName: person?.full_name ?? "", preferredName: person?.preferred_name ?? "", roleName: role?.name ?? "", roleGroup: role?.role_group ?? "", assignmentStatus: String(row.status), auditionStatus: "" });
  }
  for (const row of auditions ?? []) {
    const person = row.people as unknown as { full_name: string; preferred_name: string; email: string } | null;
    const reviewRows = (row.audition_reviews ?? []) as Array<{ recommendation: string }>;
    candidates.push({ personId: String(row.person_id), auditionSubmissionId: String(row.id), email: person?.email ?? "", auditionEmail: row.applicant_email, callbackStatus: row.callback_status, callbackRecommended: row.room_recommendation === "callback" || row.callback_status === "recommended", fullName: person?.full_name ?? "", preferredName: person?.preferred_name ?? "", roleName: "Audition applicant", roleGroup: "auditions", assignmentStatus: "", auditionStatus: String(row.audition_status), auditionRecommendations: [...new Set(reviewRows.map((review) => String(review.recommendation)).filter(Boolean))] });
  }
  return candidates;
}

function audienceFrom(formData: FormData): AudienceSelection {
  const mode = z.enum(["all", "role_group", "assignment_status", "audition_status", "audition_recommendation", "individual", "callback_list"]).parse(String(formData.get("audienceMode") ?? ""));
  return { mode, value: String(formData.get("audienceValue") ?? ""), personIds: formData.getAll("personId").map(String) };
}

export async function createCommunicationTemplateAction(formData: FormData) {
  await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  await requireCommunicationManager(projectId);
  const templateType = typeSchema.parse(String(formData.get("messageType") ?? "custom"));
  const name = z.string().trim().min(1).max(160).parse(String(formData.get("name") ?? ""));
  const subject = z.string().trim().min(1).max(300).parse(String(formData.get("subject") ?? ""));
  const body = sanitizeRichText(String(formData.get("bodyHtml") ?? ""));
  if (!stripRichTextToPlain(body)) redirect(route(projectId, "error", "Template message is required."));
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("email_templates").insert({ project_id: projectId, template_type: templateType, usage_tags:[templateType], name, subject_template: subject, body_template: body, active: true });
  if (error) redirect(route(projectId, "error", error.message));
  revalidatePath(`/projects/${projectId}/communications`);
  redirect(route(projectId, "success", "Reusable email template created."));
}

export async function createCommunicationDraftAction(formData: FormData) {
  const user = await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  await requireCommunicationManager(projectId);
  const messageType = typeSchema.parse(String(formData.get("messageType") ?? "custom"));
  const inDirector=formData.get("directorWorkflow")==="yes";
  const back=(kind:"success"|"error",message:string,id?:string) => (inDirector?directorCampaignRoute:route)(projectId,kind,message,id);
  if(inDirector&&messageType!=="audition_callback")redirect(back("error","Choose a callback invitation for this step."));
  const name = z.string().trim().min(1).max(160).parse(String(formData.get("name") ?? ""));
  const subjectTemplate = z.string().trim().min(1).max(300).parse(String(formData.get("subject") ?? ""));
  const bodyTemplate = sanitizeRichText(String(formData.get("bodyHtml") ?? ""));
  if (!stripRichTextToPlain(bodyTemplate)) redirect(back( "error", "Email message is required."));
  const selection = audienceFrom(formData);
  if (selection.mode === "callback_list" && messageType !== "audition_callback") redirect(back("error","The callback list is only available for callback invitations."));
  const supabase = await createSupabaseServerClient();
  const [{ data: project }, candidates] = await Promise.all([supabase.from("projects").select("title").eq("id", projectId).single(), loadCandidates(projectId)]);
  if(inDirector){
    const {data:slots,error:slotError}=await supabase.from("audition_slots").select("id,audition_sessions!inner(project_id,session_type,is_published)")
      .eq("audition_sessions.project_id",projectId).eq("audition_sessions.session_type","callback").eq("audition_sessions.is_published",true)
      .eq("status","open").gt("starts_at",new Date().toISOString()).limit(1);
    if(slotError||!slots?.length)redirect(back("error","Add a published callback session with an upcoming slot before preparing invitations."));
  }
  const candidatePool = messageType === "audition_callback" ? candidates.filter((candidate) => candidate.auditionSubmissionId && (!inDirector||!["invited","declined"].includes(candidate.callbackStatus??""))).map((candidate)=>({...candidate,email:candidate.auditionEmail||candidate.email})) : candidates;
  let selected = selectCommunicationCandidates(candidatePool, selection);
  if (!selected.length) redirect(back( "error", "No recipients with email addresses matched that audience."));
  if (selected.length > 500) redirect(back( "error", "A campaign may contain at most 500 recipients. Narrow the audience and create another draft."));
  const callbackNotes = new Map<string,string>();
  if (messageType === "audition_callback") {
    const submissionIds = selected.map((candidate) => candidate.auditionSubmissionId).filter((id): id is string => Boolean(id));
    const { data: existing } = await supabase.from("callback_invitations").select("submission_id,public_token").in("submission_id", submissionIds);
    const existingIds = new Set((existing ?? []).map((row) => String(row.submission_id)));
    const missing = submissionIds.filter((id) => !existingIds.has(id)).map((submissionId) => ({ project_id: projectId, submission_id: submissionId, created_by: user.id, expires_at: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString() }));
    if (missing.length) {
      const { error: inviteError } = await supabase.from("callback_invitations").insert(missing);
      if (inviteError) redirect(back( "error", `Callback links could not be prepared: ${inviteError.message}`));
    }
    const { data: invitations, error: invitationError } = await supabase.from("callback_invitations").select("submission_id,public_token").in("submission_id", submissionIds);
    if (invitationError) redirect(back( "error", `Callback links could not be loaded: ${invitationError.message}`));
    const tokenBySubmission = new Map((invitations ?? []).map((row) => [String(row.submission_id), String(row.public_token)]));
    if (submissionIds.some((id)=>!tokenBySubmission.has(id))) redirect(back("error","One or more private callback links could not be loaded. No campaign was created."));
    const { data: notes, error: notesError } = await createSupabaseAdminClient().from("audition_applicant_messages")
      .select("submission_id,callback_note").in("submission_id",submissionIds);
    if (notesError) redirect(back("error","Applicant messages could not be loaded. No campaign was created."));
    for (const note of notes??[]) callbackNotes.set(note.submission_id,note.callback_note);
    const base = (process.env.NEXT_PUBLIC_SITE_URL || "https://productionmanagement.mlounello.com").replace(/\/+$/, "");
    selected = selected.map((candidate) => ({ ...candidate, callbackResponseUrl: `${base}/callbacks/${tokenBySubmission.get(candidate.auditionSubmissionId ?? "")}` }));
  }
  const audienceDescription = selection.mode === "all" ? (messageType === "audition_callback" ? "All audition applicants" : "All assigned people and audition applicants") : selection.mode === "individual" ? `${selected.length} selected people` : `${communicationTypeLabel(selection.mode)}: ${selection.value}`;
  const { data: campaign, error } = await supabase.from("communication_campaigns").insert({ project_id: projectId, template_id: String(formData.get("templateId") || "") || null, name, message_type: messageType, subject_template: subjectTemplate, body_template: bodyTemplate, audience_description: audienceDescription, audience_filter: selection, recipient_count: selected.length, created_by: user.id }).select("id").single();
  if (error || !campaign) redirect(back( "error", error?.message ?? "Could not create campaign draft."));
  const rows = selected.map((candidate) => {
    const rendered = renderCommunication(subjectTemplate, bodyTemplate, communicationVariables(candidate, project?.title ?? "this production"));
    const note = applicantPersonalMessageHtml(callbackNotes.get(candidate.auditionSubmissionId ?? ""));
    const privateLink=candidate.callbackResponseUrl&&!rendered.body.includes(candidate.callbackResponseUrl)
      ? renderCommunication("",'<p><a href="{{callback_response_url}}">Choose or confirm your callback time</a></p>',{callback_response_url:candidate.callbackResponseUrl}).body:"";
    const body=rendered.body+privateLink+(note?`<p><strong>A note from the directing team</strong></p>${note}`:"");
    return { campaign_id: campaign.id, person_id: candidate.personId, role_assignment_id: candidate.assignmentId ?? null, audition_submission_id: candidate.auditionSubmissionId ?? null, to_email: candidate.email, display_name: candidate.preferredName || candidate.fullName, role_name: candidate.roleName, role_group: candidate.roleGroup, subject: rendered.subject, body };
  });
  const { error: recipientError } = await supabase.from("communication_recipients").insert(rows);
  if (recipientError) { await supabase.from("communication_campaigns").delete().eq("id", campaign.id); redirect(back( "error", recipientError.message)); }
  revalidatePath(`/projects/${projectId}/communications`);
  redirect(back( "success", `Draft created for ${rows.length} recipient${rows.length === 1 ? "" : "s"}. Review it before sending.`, campaign.id));
}

export async function sendCommunicationTestAction(formData: FormData) {
  const user = await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const campaignId = uuid.parse(String(formData.get("campaignId") ?? ""));
  const testEmail = z.string().trim().email().parse(String(formData.get("testEmail") ?? ""));
  await requireCommunicationManager(projectId);
  const supabase = await createSupabaseServerClient();
  const {data:campaign}=await supabase.from("communication_campaigns").select("message_type").eq("project_id",projectId).eq("id",campaignId).maybeSingle();
  if(!campaign)redirect(route(projectId,"error","Campaign not found.",campaignId));
  const isCallback=campaign.message_type==="audition_callback";
  if(isCallback){
    const {data:role}=await supabase.rpc("get_user_role");
    if(role!=="owner"||testEmail.toLowerCase()!==user.email?.toLowerCase())
      redirect(route(projectId,"error","Only the owner can send a callback test, and only to their signed-in email address.",campaignId));
  }
  const { data: recipient } = await supabase.from("communication_recipients").select("subject, body").eq("campaign_id", campaignId).order("created_at").limit(1).maybeSingle();
  if (!recipient) redirect(route(projectId, "error", "This draft has no preview recipient.", campaignId));
  const subject = `[TEST] ${recipient.subject}`;
  const previewBody=isCallback ? recipient.body.replace(/https?:\/\/[^\s"'<>]+\/callbacks\/[0-9a-f-]+/gi,"#callback-link-removed-from-test") : recipient.body;
  const body = `<div><strong>TEST ONLY</strong> — This preview was sent only to ${testEmail}.${isCallback?" The private callback link has been removed.":""}</div>${previewBody}`;
  try {
    const provider = await sendHtmlEmail({ to: testEmail, subject, html: body }, { projectId });
    await supabase.from("email_messages").insert({ project_id: projectId, campaign_id: campaignId, message_type: "communication_test", to_email: testEmail, subject, body, status: "sent", provider_message_id: provider.id, sent_at: new Date().toISOString(), created_by: user.id });
  } catch (error) {
    await supabase.from("email_messages").insert({ project_id: projectId, campaign_id: campaignId, message_type: "communication_test", to_email: testEmail, subject, body, status: "failed", created_by: user.id });
    redirect(route(projectId, "error", error instanceof Error ? error.message : "Test email failed.", campaignId));
  }
  redirect(route(projectId, "success", `Test sent only to ${testEmail}. Campaign recipients were not contacted.`, campaignId));
}

export async function sendCommunicationCampaignAction(formData: FormData) {
  const user = await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const campaignId = uuid.parse(String(formData.get("campaignId") ?? ""));
  const back=(kind:"success"|"error",message:string,id?:string) =>
    (formData.get("directorWorkflow")==="yes"?directorCampaignRoute:route)(projectId,kind,message,id);
  if (formData.get("confirmSend") !== "on") redirect(back( "error", "Confirm that you reviewed the recipients and message before sending.", campaignId));
  await requireCommunicationManager(projectId);
  const supabase = await createSupabaseServerClient();
  const { data: campaign } = await supabase.from("communication_campaigns").select("id, message_type, status").eq("id", campaignId).eq("project_id", projectId).maybeSingle();
  if (!campaign || !["draft", "partial", "sending"].includes(campaign.status)) redirect(back( "error", "This campaign is not available to send.", campaignId));
  if (!await acceptsProjectOperations(projectId)) redirect(back("error","Email is paused for this production.",campaignId));
  if(campaign.message_type==="audition_callback"){
    const {data:role}=await supabase.rpc("get_user_role");
    if(role!=="owner")redirect(back("error","Only the Production Management owner can send callback invitations.",campaignId));
  }
  const { data: recipients, error } = await supabase.from("communication_recipients").select("id, person_id, audition_submission_id, to_email, subject, body, status").eq("campaign_id", campaignId).in("status", ["draft", "failed", "sending"]).order("display_name");
  if (error) redirect(back( "error", error.message, campaignId));
  if(campaign.message_type==="audition_callback" && recipients?.length){
    const ids=[...new Set(recipients.map((recipient)=>recipient.audition_submission_id).filter((id):id is string=>Boolean(id)))];
    const [{data:active,error:activeError},{data:invites,error:inviteError}]=await Promise.all([
      supabase.from("audition_submissions").select("id").eq("project_id",projectId).in("id",ids).is("cancelled_at",null).neq("status","cancelled"),
      supabase.from("callback_invitations").select("submission_id,status,expires_at,sent_at").eq("project_id",projectId).in("submission_id",ids),
    ]);
    const eligible=new Set((invites??[]).filter((invite)=>invite.status==="draft"||invite.status==="invited")
      .filter((invite)=>(formData.get("directorWorkflow")!=="yes"||!invite.sent_at)&&(!invite.expires_at||Date.parse(invite.expires_at)>Date.now())).map((invite)=>invite.submission_id));
    if(activeError||inviteError||active?.length!==ids.length||recipients.some((recipient)=>!recipient.audition_submission_id||!eligible.has(recipient.audition_submission_id))){
      redirect(back("error","An applicant was removed or a callback invitation is no longer available. Prepare a fresh review draft before sending.",campaignId));
    }
  }
  if (!recipients?.length) {
    const { data: existing } = await supabase.from("communication_recipients").select("status").eq("campaign_id", campaignId);
    const existingSent = (existing ?? []).filter((row) => row.status === "sent").length;
    const existingFailed = (existing ?? []).filter((row) => row.status === "failed").length;
    await supabase.from("communication_campaigns").update({ status: existingFailed ? "partial" : "sent", sent_count: existingSent, failed_count: existingFailed, sent_at: existingSent ? new Date().toISOString() : null }).eq("id", campaignId);
    redirect(back( "success", "Campaign delivery states reconciled; no unsent recipients remain.", campaignId));
  }
  await supabase.from("communication_campaigns").update({ status: "sending", reviewed_by: user.id, reviewed_at: new Date().toISOString() }).eq("id", campaignId);
  for (let start = 0; start < recipients.length; start += 100) {
    const prepared = (await Promise.all(recipients.slice(start, start + 100).map(async (recipient) => {
      const { data: prior } = await supabase.from("email_messages").select("id").eq("campaign_recipient_id", recipient.id).eq("status", "sent").maybeSingle();
      if (prior) { await supabase.from("communication_recipients").update({ status: "sent", error_message: "" }).eq("id", recipient.id); return null; }
      await supabase.from("communication_recipients").update({ status: "sending", error_message: "" }).eq("id", recipient.id);
      const { data: message, error: messageError } = await supabase.from("email_messages").insert({ project_id: projectId, person_id: recipient.person_id, campaign_id: campaignId, campaign_recipient_id: recipient.id, message_type: campaign.message_type, to_email: recipient.to_email, subject: recipient.subject, body: recipient.body, status: "queued", created_by: user.id }).select("id").single();
      if (messageError || !message) { await supabase.from("communication_recipients").update({ status: "failed", error_message: messageError?.message ?? "Could not create email audit record." }).eq("id", recipient.id); return null; }
      return { recipient, message };
    }))).filter((item): item is NonNullable<typeof item> => item !== null);
    if (!prepared.length) continue;
    try {
      const stableIds = prepared.map(({ recipient }) => recipient.id).sort().join(",");
      const key = `pm-campaign-${campaignId}-${createHash("sha256").update(stableIds).digest("hex").slice(0, 32)}`;
      const providers = await sendHtmlEmailBatch(prepared.map(({ recipient }) => ({ to: recipient.to_email, subject: recipient.subject, html: recipient.body })), { idempotencyKey: key, projectId });
      await Promise.all(prepared.map(async ({ recipient, message }, index) => {
        const provider = providers[index];
        const now = new Date().toISOString();
        await Promise.all([supabase.from("email_messages").update({ status: "sent", provider_message_id: provider.id, sent_at: now }).eq("id", message.id), supabase.from("communication_recipients").update({ status: "sent", provider_message_id: provider.id, sent_at: now, error_message: "" }).eq("id", recipient.id)]);
        if (campaign.message_type === "audition_callback" && recipient.audition_submission_id) {
          await Promise.all([
            supabase.from("callback_invitations").update({ status: "invited", sent_at: now, updated_at: now }).eq("submission_id", recipient.audition_submission_id).in("status", ["draft", "invited"]),
            supabase.from("audition_submissions").update({ callback_status: "invited" }).eq("id", recipient.audition_submission_id).is("cancelled_at", null)
          ]);
        }
      }));
    } catch (sendError) {
      const messageText = sendError instanceof Error ? sendError.message : "Email delivery failed.";
      await Promise.all(prepared.flatMap(({ recipient, message }) => [supabase.from("email_messages").update({ status: "failed" }).eq("id", message.id), supabase.from("communication_recipients").update({ status: "failed", error_message: messageText }).eq("id", recipient.id)]));
    }
  }
  const { data: final } = await supabase.from("communication_recipients").select("status").eq("campaign_id", campaignId);
  const sent = (final ?? []).filter((row) => row.status === "sent").length;
  const failed = (final ?? []).filter((row) => row.status === "failed").length;
  const status = failed ? "partial" : "sent";
  await supabase.from("communication_campaigns").update({ status, sent_count: sent, failed_count: failed, sent_at: sent ? new Date().toISOString() : null }).eq("id", campaignId);
  let calendarNotice = "";
  if (campaign.message_type === "audition_callback" && sent) {
    try {
      const calendar = await syncSingleGroupCallbackCalendar(projectId);
      if (calendar?.status === "failed" || calendar?.status === "partial" || calendar?.warnings.length) {
        calendarNotice = " Callback calendar sync needs attention. Use Sync group callback invitations under Prepare callbacks.";
      }
    } catch {
      calendarNotice = " Callback calendar sync needs attention. Use Sync group callback invitations under Prepare callbacks.";
    }
  }
  if (campaign.message_type === "recognition" && sent) await supabase.from("profile_accomplishments").update({ notified_at: new Date().toISOString() }).eq("announcement_campaign_id", campaignId);
  revalidatePath(`/projects/${projectId}/communications`);
  const resultMessage = failed ? `${sent} sent; ${failed} failed. Review errors and retry only failed recipients.` : `${sent} email${sent === 1 ? "" : "s"} sent.`;
  redirect(back(failed || calendarNotice ? "error" : "success", resultMessage + calendarNotice, campaignId));
}

export async function cancelCommunicationCampaignAction(formData: FormData) {
  await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const campaignId = uuid.parse(String(formData.get("campaignId") ?? ""));
  await requireCommunicationManager(projectId);
  const supabase = await createSupabaseServerClient();
  if(formData.get("directorWorkflow")==="yes"){
    const {data:role}=await supabase.rpc("get_user_role");
    if(role!=="owner")redirect(directorCampaignRoute(projectId,"error","Only the owner can discard a batch from final review.",campaignId));
    const {data,error}=await supabase.from("communication_campaigns").update({status:"cancelled"})
      .eq("id",campaignId).eq("project_id",projectId).eq("message_type","audition_callback").eq("status","draft").select("id").maybeSingle();
    if(error||!data)redirect(directorCampaignRoute(projectId,"error","Only an unsent callback draft can be discarded here.",campaignId));
    redirect(directorCampaignRoute(projectId,"success","Draft discarded. No invitation was sent."));
  }
  await supabase.from("communication_campaigns").update({ status: "cancelled" }).eq("id", campaignId).eq("project_id", projectId).in("status", ["draft", "partial", "sending"]);
  redirect(route(projectId, "success", "Campaign cancelled. No unsent recipients were contacted."));
}

export async function createRecognitionAction(formData: FormData) {
  const user = await requireUser();
  const projectId = uuid.parse(String(formData.get("projectId") ?? ""));
  const personId = uuid.parse(String(formData.get("personId") ?? ""));
  await requireCommunicationManager(projectId);
  const title = z.string().trim().min(1).max(200).parse(String(formData.get("title") ?? ""));
  const issuer = z.string().trim().max(180).parse(String(formData.get("issuer") ?? ""));
  const description = z.string().trim().max(4000).parse(String(formData.get("description") ?? ""));
  const accomplishmentType = z.string().trim().min(1).max(80).parse(String(formData.get("accomplishmentType") ?? "recognition"));
  const visibility = z.enum(["client_visible", "management_only"]).parse(String(formData.get("visibility") ?? "client_visible"));
  const prepare = formData.get("prepareAnnouncement") === "on";
  if (prepare && visibility === "management_only") redirect(route(projectId, "error", "A management-only accomplishment cannot be prepared as a recipient announcement."));
  const supabase = await createSupabaseServerClient();
  const { data: accomplishment, error } = await supabase.from("profile_accomplishments").insert({ person_id: personId, project_id: projectId, role_assignment_id: String(formData.get("roleAssignmentId") || "") || null, accomplishment_type: accomplishmentType, title, issuer, awarded_on: String(formData.get("awardedOn") || "") || null, description, visibility, created_by: user.id }).select("id").single();
  if (error || !accomplishment) redirect(route(projectId, "error", error?.message ?? "Could not save recognition."));
  if (!prepare) redirect(route(projectId, "success", "Recognition saved to the person’s durable profile."));
  const [{ data: project }, { data: person }] = await Promise.all([supabase.from("projects").select("title").eq("id", projectId).single(), supabase.from("people").select("full_name, preferred_name, email").eq("id", personId).single()]);
  if (!person?.email) redirect(route(projectId, "error", "Recognition was saved, but the person has no email address for an announcement."));
  const subjectTemplate = `Congratulations on {{recognition_title}}`;
  const bodyTemplate = `<h3>Congratulations, {{person_name}}!</h3><p>We are pleased to recognize you for <strong>{{recognition_title}}</strong>.</p><p>{{recognition_description}}</p><p>{{recognition_issuer}}</p>`;
  const { data: campaign } = await supabase.from("communication_campaigns").insert({ project_id: projectId, name: `${title} · ${person.preferred_name || person.full_name}`, message_type: "recognition", subject_template: subjectTemplate, body_template: bodyTemplate, audience_description: person.full_name, audience_filter: { mode: "individual", personIds: [personId] }, recipient_count: 1, created_by: user.id }).select("id").single();
  if (!campaign) redirect(route(projectId, "error", "Recognition was saved, but the announcement draft could not be created."));
  const candidate: CommunicationCandidate = { personId, email: person.email, fullName: person.full_name, preferredName: person.preferred_name, roleName: "", roleGroup: "", assignmentStatus: "", auditionStatus: "" };
  const rendered = renderCommunication(subjectTemplate, bodyTemplate, communicationVariables(candidate, project?.title ?? "this production", { recognition_title: title, recognition_issuer: issuer, recognition_date: String(formData.get("awardedOn") || ""), recognition_description: description }));
  await supabase.from("communication_recipients").insert({ campaign_id: campaign.id, person_id: personId, to_email: person.email, display_name: person.preferred_name || person.full_name, subject: rendered.subject, body: rendered.body });
  await supabase.from("profile_accomplishments").update({ announcement_campaign_id: campaign.id }).eq("id", accomplishment.id);
  redirect(route(projectId, "success", "Recognition saved and announcement draft prepared for review.", campaign.id));
}
