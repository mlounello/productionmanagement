// Dependency-free so the safety rules can be unit-tested with fakes (no database, no email).

export type DueSheet = { project_id: string; sheet_date: string };
export type AutoSheetDeps = {
  /** Master switch, e.g. ENABLE_AUTO_CALL_SHEETS=true. Off unless explicitly enabled. */
  enabled: boolean;
  /** Real email is disabled in this environment. */
  emailDisabled: boolean;
  /** Empty means "no restriction"; otherwise only these productions may be touched. */
  allowlist: readonly string[];
  due(limit: number): Promise<DueSheet[]>;
  /** Atomically claim a (production, date). True only for the single caller that inserted the row. */
  claim(due: DueSheet): Promise<boolean>;
  release(due: DueSheet): Promise<void>;
  /** A call sheet someone already published for that date (by hand or an earlier run). */
  existingPublishedSheet(due: DueSheet): Promise<string | null>;
  createPublishedSheet(due: DueSheet): Promise<{ id: string; revision: number } | null>;
  linkRun(due: DueSheet, sheetId: string): Promise<void>;
  queueEmails(due: DueSheet, sheet: { id: string; revision: number }): Promise<number>;
};

export type AutoSheetOutcome =
  | { status: "disabled" | "email-disabled" }
  | { status: "ran"; created: number; skippedExisting: number; skippedClaimed: number; skippedAllowlist: number; failed: number; emailsQueued: number };

export async function runAutoCallSheets(deps: AutoSheetDeps, limit = 10): Promise<AutoSheetOutcome> {
  if (!deps.enabled) return { status: "disabled" };
  if (deps.emailDisabled) return { status: "email-disabled" };
  const out = { created: 0, skippedExisting: 0, skippedClaimed: 0, skippedAllowlist: 0, failed: 0, emailsQueued: 0 };
  for (const due of await deps.due(limit)) {
    if (deps.allowlist.length && !deps.allowlist.includes(due.project_id)) { out.skippedAllowlist++; continue; }
    if (!(await deps.claim(due))) { out.skippedClaimed++; continue; }
    try {
      const existing = await deps.existingPublishedSheet(due);
      if (existing) { await deps.linkRun(due, existing); out.skippedExisting++; continue; }
      const sheet = await deps.createPublishedSheet(due);
      if (!sheet) throw new Error("Call sheet could not be created.");
      await deps.linkRun(due, sheet.id);
      out.created++;
      out.emailsQueued += await deps.queueEmails(due, sheet);
    } catch {
      // The claim is released only if no sheet was created; email retries are safe because keys are idempotent.
      await deps.release(due).catch(() => undefined);
      out.failed++;
    }
  }
  return { status: "ran", ...out };
}

/** Audiences that should receive an automatic sheet: active audiences allowed to see call sheets. */
export function autoSheetAudienceIds(audiences: readonly { id: string; active: boolean; sections: readonly string[] | null }[]) {
  return audiences.filter(a => a.active && (a.sections ?? []).includes("call-sheets")).map(a => a.id);
}

export type SnapshotEventLite = { id: string; starts_at: string; ends_at: string | null; location: string };
export type CurrentEventLite = SnapshotEventLite;

/**
 * True when the published schedule for a sheet's date no longer matches what the sheet recorded.
 * Compares times and places, ignoring order. Staff decide whether to publish a new revision;
 * nothing is sent automatically.
 */
export function sheetNeedsReview(snapshot: readonly SnapshotEventLite[] | null, current: readonly CurrentEventLite[]) {
  if (!snapshot) return false;
  const key = (e: SnapshotEventLite) => `${e.id}|${Date.parse(e.starts_at)}|${e.ends_at ? Date.parse(e.ends_at) : ""}|${(e.location ?? "").trim()}`;
  const before = snapshot.map(key).sort();
  const after = current.map(key).sort();
  return before.length !== after.length || before.some((value, index) => value !== after[index]);
}
