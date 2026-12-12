import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { summarizePendingChanges, type PendingEvent } from "@/lib/production-book-pending-changes";

// Server-only: reads outbound email job keys (service role) after the caller has checked Book permission.
export async function loadPendingChanges(projectId: string) {
  const admin = createSupabaseAdminClient();
  const [detailRows, jobRows] = await Promise.all([
    admin.from("production_schedule_details").select("calendar_item_id,publication_status,revision,calendar_items!inner(title,starts_at)")
      .eq("project_id", projectId).in("publication_status", ["published", "canceled"]),
    admin.from("outbound_email_jobs").select("idempotency_key").eq("project_id", projectId)
      .like("idempotency_key", "production-book-notice:event:%").in("status", ["queued", "processing", "sent", "uncertain"]).limit(5000),
  ]);
  if (detailRows.error || jobRows.error) return null;
  const events: PendingEvent[] = (detailRows.data ?? []).flatMap(row => {
    const item = row.calendar_items as unknown as { title: string; starts_at: string | null } | null;
    return item?.starts_at ? [{ id: row.calendar_item_id as string, title: item.title, startsAt: item.starts_at,
      status: row.publication_status as "published" | "canceled", revision: Number(row.revision) }] : [];
  });
  return summarizePendingChanges(events, (jobRows.data ?? []).map(row => String(row.idempotency_key)));
}
