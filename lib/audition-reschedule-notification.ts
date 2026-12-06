import "server-only";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { DISABLE_OUTBOUND_EMAIL, SITE_URL } from "@/lib/config";
import { deliverQueuedEmails, queueHtmlEmail, requeueKnownFailedEmail } from "@/lib/outbound-email-queue";
import { auditionConfirmationPath, auditionRescheduledEmail, type AuditionRescheduleBooking } from "@/lib/audition-confirmation-model";
import { acceptsProjectOperations } from "@/lib/project-lifecycle-server";

export async function deliverAuditionRescheduleNotice(projectId: string, submissionId: string, auditId: string, retryFailed = false) {
  if (DISABLE_OUTBOUND_EMAIL || !await acceptsProjectOperations(projectId)) throw new Error("Email delivery is turned off.");
  const admin = createSupabaseAdminClient();
  const [{ data: audit, error: auditError }, { data: latest }, { data: submission }, { data: settings }] = await Promise.all([
    admin.from("audit_log").select("id,before_value,after_value").eq("id", auditId).eq("entity_id", submissionId).eq("action", "audition_rescheduled").maybeSingle(),
    admin.from("audit_log").select("id").eq("entity_id", submissionId).eq("action", "audition_rescheduled").order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
    admin.from("audition_submissions").select("person_id,answers,applicant_token,applicant_email,form:audition_forms!inner(public_token),project:projects!inner(title),audition_submission_slots(field_key,slot_id)")
      .eq("id", submissionId).eq("project_id", projectId).is("cancelled_at", null).eq("status", "submitted").maybeSingle(),
    admin.from("project_google_calendar_settings").select("audition_materials_enabled,audition_materials_url").eq("project_id", projectId).maybeSingle(),
  ]);
  if (auditError || !audit || !submission || latest?.id !== auditId || audit.after_value?.project_id !== projectId || audit.after_value?.notification_status === "not_requested") {
    throw new Error("This notification is no longer eligible. Only the most recent active reschedule can be sent.");
  }
  const updated = audit.after_value.bookings as AuditionRescheduleBooking[];
  if (!updated.every((booking) => submission.audition_submission_slots.some((slot) => slot.field_key === booking.field_key && slot.slot_id === booking.slot_id))) {
    throw new Error("The participant’s booking changed again. This notice is no longer current.");
  }
  const key = `pm-audition-reschedule-${auditId}`;
  let { data: job, error: jobError } = await admin.from("outbound_email_jobs").select("id,status").eq("idempotency_key", key).maybeSingle();
  if (jobError) throw new Error("The delivery status could not be checked.");
  if (!job) {
    if (!submission.applicant_email) throw new Error("No applicant email address is available.");
    const form = submission.form as unknown as { public_token: string };
    const project = submission.project as unknown as { title: string };
    const name = [submission.answers?.preferred_name, submission.answers?.full_name].find((value): value is string => typeof value === "string" && !!value.trim())?.trim() ?? "";
    job = await queueHtmlEmail(auditionRescheduledEmail({
      to: submission.applicant_email, applicantName: name, productionTitle: project.title,
      previous: audit.before_value.bookings, updated,
      manageUrl: submission.applicant_token ? new URL(auditionConfirmationPath(form.public_token, submission.applicant_token), SITE_URL).href : undefined,
      materialsUrl: settings?.audition_materials_enabled ? settings.audition_materials_url : undefined,
    }), { idempotencyKey: key, projectId, personId: submission.person_id ?? undefined });
  }
  if (job.status === "failed" && retryFailed) {
    await requeueKnownFailedEmail(job.id);
    job.status = "queued";
  }
  if (job.status !== "queued") return job.status;
  const [result] = await deliverQueuedEmails({ jobId: job.id, limit: 1 });
  if (result) return result.status;
  const { data: current } = await admin.from("outbound_email_jobs").select("status").eq("id", job.id).maybeSingle();
  return current?.status ?? "queued";
}

export async function recordAuditionRescheduleNoticeFailure(auditId: string, submissionId: string) {
  const admin = createSupabaseAdminClient();
  const { data } = await admin.from("audit_log").select("after_value")
    .eq("id", auditId).eq("entity_id", submissionId).eq("action", "audition_rescheduled").maybeSingle();
  if (data?.after_value?.notification_status === "requested") {
    await admin.from("audit_log").update({ after_value: { ...data.after_value, notification_attempt: "failed_to_queue" } })
      .eq("id", auditId).eq("entity_id", submissionId).eq("action", "audition_rescheduled");
  }
}
