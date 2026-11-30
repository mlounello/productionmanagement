import "server-only";
import { ENABLE_PLAYBILL_WRITES } from "@/lib/config";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export type PlaybillBioCheck = {
  state: "missing" | "not_required" | "inactive" | "unlinked" | "missing_person_link" | "review" | "ready" | "matched" | "imported" | "pushed";
  reason?: string;
  playbill_status?: string;
  production_status?: string;
  playbill_bio?: string;
};

export function hasPlaybillApproval(result: PlaybillBioCheck) {
  return ["matched", "imported"].includes(result.state) && ["approved", "locked"].includes(result.playbill_status ?? "");
}

export async function checkPlaybillBio(submissionId: string, includeComparison = false): Promise<PlaybillBioCheck> {
  const { data, error } = await createSupabaseAdminClient().rpc("reconcile_playbill_bio", {
    target_submission_id: submissionId, include_comparison: includeComparison, allow_link_repair: ENABLE_PLAYBILL_WRITES,
  });
  if (error || !data?.state) throw new Error("Playbill’s bio could not be checked. Try again before sending a reminder or replacing a copy.");
  return data as PlaybillBioCheck;
}
