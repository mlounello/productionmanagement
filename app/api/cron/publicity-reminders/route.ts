import { NextRequest, NextResponse } from "next/server";
import { runAutomaticPublicityReminders } from "@/lib/publicity-reminder-automation";
import { runPublicitySyncReconciliation } from "@/lib/publicity-sync-reconciliation";
import { deliverQueuedEmails } from "@/lib/outbound-email-queue";
import { queueDueBookReminderEmails } from "@/lib/production-book-reminder-email";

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
    const publicitySync = await runPublicitySyncReconciliation();
    const reminders = await runAutomaticPublicityReminders();
    const emailQueue = await deliverQueuedEmails({ limit: 20 }).catch((error) => ({ error: error instanceof Error ? error.message : "Email queue unavailable." }));
    return NextResponse.json({ ok: true, publicitySync, reminders, bookReminders, emailQueue });
  } catch (error) {
    return NextResponse.json({
      ok: false,
      error: error instanceof Error ? error.message : "Automatic publicity reminders failed."
    }, { status: 500 });
  }
}
