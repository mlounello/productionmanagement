import "server-only";
import { z } from "zod";
import { DISABLE_OUTBOUND_EMAIL } from "@/lib/config";
import { queueHtmlEmail } from "@/lib/outbound-email-queue";
import { bookAcknowledgmentReminderPrefix } from "@/lib/production-book-reminders";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export type BookReminderRecipient = {request_id:string;person_id:string;email:string};

export async function queueBookReminderEmails(projectId: string, recipients: BookReminderRecipient[]) {
  let queued = 0;
  for (const recipient of recipients) {
    if (!z.string().email().safeParse(recipient.email).success) continue;
    try {
      const job = await queueHtmlEmail({
        to: recipient.email,
        subject: "ProdMind Production Book acknowledgment reminder",
        html: "<p>A Production Book acknowledgment is still outstanding.</p><p>Use the individual acknowledgment link you received from your production team. If you need help finding it, contact the person who sent it to you.</p>",
      }, {
        projectId, personId: recipient.person_id,
        idempotencyKey: bookAcknowledgmentReminderPrefix + recipient.request_id,
      });
      if (["queued", "processing", "sent"].includes(job.status)) queued++;
    } catch {
      // An existing job is retained if its recipient changed.
    }
  }
  return queued;
}

export async function queueDueBookReminderEmails() {
  if (DISABLE_OUTBOUND_EMAIL) return {eligible:0,queued:0};
  const admin = createSupabaseAdminClient();
  const {data,error} = await admin.rpc("due_book_acknowledgment_reminders", {batch_limit:20});
  if (error) throw new Error("Scheduled Production Book reminders could not be verified.");
  const recipients = (data ?? []) as (BookReminderRecipient & {project_id:string})[];
  const recipientsByProject = new Map<string,BookReminderRecipient[]>();
  for (const recipient of recipients) {
    const list = recipientsByProject.get(recipient.project_id) ?? [];
    list.push(recipient);
    recipientsByProject.set(recipient.project_id,list);
  }
  let queued = 0;
  for (const [project,group] of recipientsByProject) queued += await queueBookReminderEmails(project,group);
  return {eligible:recipients.length,queued};
}
