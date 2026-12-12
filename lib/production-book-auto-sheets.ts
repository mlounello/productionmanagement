import "server-only";
import { DISABLE_OUTBOUND_EMAIL } from "@/lib/config";
import { queueHtmlEmail } from "@/lib/outbound-email-queue";
import { bookNoticeKeyPrefix } from "@/lib/production-book-notices";
import { autoSheetAudienceIds, runAutoCallSheets, type AutoSheetDeps, type DueSheet } from "@/lib/production-book-auto-sheets-core";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

/** Off unless explicitly enabled. Never set by this code; an owner sets it per environment. */
const enabled = () => process.env.ENABLE_AUTO_CALL_SHEETS?.trim().toLowerCase() === "true";
const allowlist = () => (process.env.AUTO_CALL_SHEET_PROJECT_ALLOWLIST ?? "").split(",").map(v => v.trim()).filter(Boolean);

export async function runScheduledCallSheets() {
  const admin = createSupabaseAdminClient();
  const deps: AutoSheetDeps = {
    enabled: enabled(),
    emailDisabled: DISABLE_OUTBOUND_EMAIL,
    allowlist: allowlist(),
    async due(limit) {
      // With an allowlist, look past the first batch so other productions cannot crowd the allowed ones out.
      const wide = allowlist().length > 0;
      const { data, error } = await admin.rpc("due_auto_call_sheets", { batch_limit: wide ? 500 : limit });
      if (error) throw new Error("Automatic call sheets could not be checked.");
      const rows = (data ?? []) as DueSheet[];
      return wide ? rows.filter(row => allowlist().includes(row.project_id)).slice(0, limit) : rows;
    },
    async claim(due) {
      const { data, error } = await admin.from("production_call_sheet_runs")
        .upsert({ project_id: due.project_id, sheet_date: due.sheet_date }, { onConflict: "project_id,sheet_date", ignoreDuplicates: true })
        .select("project_id");
      return !error && (data?.length ?? 0) === 1;
    },
    async release(due) {
      await admin.from("production_call_sheet_runs").delete().eq("project_id", due.project_id).eq("sheet_date", due.sheet_date).is("call_sheet_id", null);
    },
    async existingPublishedSheet(due) {
      const { data } = await admin.from("production_call_sheets").select("id")
        .eq("project_id", due.project_id).eq("sheet_date", due.sheet_date).eq("status", "published").limit(1).maybeSingle();
      return data?.id ?? null;
    },
    async createPublishedSheet(due) {
      const { data: audiences } = await admin.from("production_book_audiences").select("id,active,sections").eq("project_id", due.project_id);
      const audienceIds = autoSheetAudienceIds(audiences ?? []);
      if (!audienceIds.length) return null;
      // Same numbering as the manual action: a leftover draft for this date must not block the insert.
      const { data: latest } = await admin.from("production_call_sheets").select("revision")
        .eq("project_id", due.project_id).eq("sheet_date", due.sheet_date).order("revision", { ascending: false }).limit(1).maybeSingle();
      const { data, error } = await admin.from("production_call_sheets").insert({
        revision: (latest?.revision ?? 0) + 1,
        project_id: due.project_id, sheet_date: due.sheet_date, title: `Call sheet · ${due.sheet_date}`,
        notes: "", status: "published", audience_ids: audienceIds, published_at: new Date().toISOString(),
      }).select("id,revision").single();
      return error || !data ? null : data;
    },
    async linkRun(due, sheetId) {
      await admin.from("production_call_sheet_runs").update({ call_sheet_id: sheetId }).eq("project_id", due.project_id).eq("sheet_date", due.sheet_date);
    },
    async queueEmails(due, sheet) {
      const { data, error } = await admin.rpc("book_notice_recipients", {
        target_project: due.project_id, notice_kind: "sheet", item_id: sheet.id, expected_revision: sheet.revision, requested_people: null,
      });
      if (error) throw new Error("Recipients could not be loaded.");
      let queued = 0;
      const seen = new Set<string>();
      for (const recipient of (data ?? []) as { email: string; person_id: string }[]) {
        const address = recipient.email?.trim().toLowerCase();
        if (!address || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || seen.has(address)) continue;
        seen.add(address);
        try {
          const job = await queueHtmlEmail({
            to: recipient.email, subject: "ProdMind Production Book · daily call sheet",
            html: "<p>There is a new daily call sheet in your ProdMind Production Book.</p><p>Use the Book link your production team shared to see the latest information.</p>",
          }, {
            projectId: due.project_id, personId: recipient.person_id,
            // Same key shape as the manual "send notice" action, so a manual send of this revision can't duplicate it.
            idempotencyKey: `${bookNoticeKeyPrefix}sheet:${sheet.id}:${sheet.revision}:${recipient.person_id}`,
          });
          if (["queued", "processing", "sent"].includes(job.status)) queued++;
        } catch {
          // The same key is reused on retry.
        }
      }
      return queued;
    },
  };
  return runAutoCallSheets(deps);
}
