import "server-only";
import { after } from "next/server";
import { DISABLE_OUTBOUND_EMAIL, SITE_URL } from "@/lib/config";
import { deliverQueuedEmails, queueHtmlEmail } from "@/lib/outbound-email-queue";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { auditionConfirmationEmail, auditionConfirmationPath, type AuditionBooking } from "@/lib/audition-confirmation-model";
import { acceptsProjectOperations } from "@/lib/project-lifecycle-server";

export function scheduleAuditionConfirmation(submissionId: string) {
  if (DISABLE_OUTBOUND_EMAIL) return;
  after(async () => {
    try {
      await sendAuditionConfirmation(submissionId);
    } catch (error) {
      // Don't log message content or the private applicant link.
      console.error("Audition confirmation could not be processed", {
        submissionId, error: error instanceof Error ? error.message : "Database operation failed",
      });
    }
  });
}

async function sendAuditionConfirmation(submissionId: string) {
  const admin = createSupabaseAdminClient();
  const { data: submission, error } = await admin.from("audition_submissions")
    .select("id,project_id,person_id,applicant_token,applicant_email,answers,form:audition_forms!inner(public_token,title),project:projects!inner(title),audition_submission_slots(audition_slots(google_calendar_event_id,google_calendar_sync_status))")
    .eq("id", submissionId).eq("confirmation_requested", true).eq("google_calendar_sync_status", "synced")
    .eq("status", "submitted").is("cancelled_at", null).maybeSingle();
  if (error) throw error;
  if (!submission?.applicant_email || !await acceptsProjectOperations(submission.project_id)) return;
  const slots = submission.audition_submission_slots as unknown as Array<{ audition_slots: { google_calendar_event_id: string | null; google_calendar_sync_status: string } | null }>;
  if (!slots.length || slots.some(({ audition_slots: slot }) => !slot?.google_calendar_event_id || slot.google_calendar_sync_status !== "synced")) return;

  const idempotencyKey = `pm-audition-confirmation-${submissionId}`;
  const { data: existing, error: lookupError } = await admin.from("outbound_email_jobs")
    .select("id,status").eq("idempotency_key", idempotencyKey).maybeSingle();
  if (lookupError) throw lookupError;
  if (existing && existing.status !== "queued") return;

  const { data: settings, error: settingsError } = await admin.from("project_google_calendar_settings")
    .select("enabled,audition_confirmation_enabled,audition_materials_enabled,audition_materials_url")
    .eq("project_id", submission.project_id).maybeSingle();
  if (settingsError) throw settingsError;
  if (!settings?.enabled || !settings.audition_confirmation_enabled) return;

  if (existing?.status === "queued") {
    await deliverQueuedEmails({ jobId: existing.id, limit: 1 });
    return;
  }

  const { data: rawBookings, error: bookingError } = await admin.rpc("get_public_audition_booking_summary", { access_token: submission.applicant_token });
  if (bookingError) throw bookingError;
  const bookings = rawBookings as AuditionBooking[] | null;
  if (!bookings?.length || bookings.length !== slots.length) return;
  const form = submission.form as unknown as { public_token: string; title: string };
  const project = submission.project as unknown as { title: string };
  const answers = submission.answers as Record<string, unknown>;
  const name = [answers.preferred_name, answers.full_name].find((value): value is string => typeof value === "string" && !!value.trim())?.trim() ?? "";
  const manageUrl = new URL(auditionConfirmationPath(form.public_token, submission.applicant_token), SITE_URL).href;
  const job = await queueHtmlEmail(auditionConfirmationEmail({
    to: submission.applicant_email,
    applicantName: name,
    productionTitle: project.title || form.title,
    bookings,
    manageUrl,
    materialsUrl: settings.audition_materials_enabled ? settings.audition_materials_url : undefined,
  }), { idempotencyKey, projectId: submission.project_id, personId: submission.person_id });
  if (job.status === "queued") await deliverQueuedEmails({ jobId: job.id, limit: 1 });
}
