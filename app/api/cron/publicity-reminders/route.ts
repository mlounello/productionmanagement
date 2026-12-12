import { NextRequest, NextResponse } from "next/server";
import { runAutomaticPublicityReminders } from "@/lib/publicity-reminder-automation";
import { runPublicitySyncReconciliation } from "@/lib/publicity-sync-reconciliation";
import { deliverQueuedEmails } from "@/lib/outbound-email-queue";
import { queueDueBookReminderEmails } from "@/lib/production-book-reminder-email";
import { runScheduledCallSheets } from "@/lib/production-book-auto-sheets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  try {
    const bookReminders = await queueDueBookReminderEmails().catch(() => ({error:"Scheduled Production Book reminders could not be queued."}));
    // Does nothing unless ENABLE_AUTO_CALL_SHEETS=true and the database update exists; failures never block the other jobs.
    const autoCallSheets = await runScheduledCallSheets().catch(() => ({status:"error"}));
    const publicitySync = await runPublicitySyncReconciliation();
    const reminders = await runAutomaticPublicityReminders();
    const emailQueue = await deliverQueuedEmails({ limit: 20 }).catch((error) => ({ error: error instanceof Error ? error.message : "Email queue unavailable." }));
    return NextResponse.json({ ok: true, publicitySync, reminders, bookReminders, autoCallSheets, emailQueue });
  } catch (error) {
    return NextResponse.json({
      ok: false,
      error: error instanceof Error ? error.message : "Automatic publicity reminders failed."
    }, { status: 500 });
  }
}
