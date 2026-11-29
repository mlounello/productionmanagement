"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

type Result = { error?: string; success?: string; revision?: string };

export async function saveApplicantMessagesAction(_state: Result, formData: FormData): Promise<Result> {
  const user = await requireUser();
  const input = z.object({
    projectId: z.string().uuid(), submissionId: z.string().uuid(), revision: z.string().max(64),
    callbackNote: z.string().trim().max(2000), offerNote: z.string().trim().max(2000),
  }).safeParse(Object.fromEntries(formData));
  if (!input.success) return { error: "Check the applicant and keep each message under 2,000 characters." };
  const { projectId, submissionId, revision, callbackNote, offerNote } = input.data;
  const supabase = await createSupabaseServerClient();
  const { data: allowed } = await supabase.rpc("can_draft_audition_messages", { target_project_id: projectId });
  if (!allowed) return { error: "You do not have applicant message access for this project." };
  const admin = createSupabaseAdminClient();
  const { data: submission } = await admin.from("audition_submissions").select("id")
    .eq("id",submissionId).eq("project_id",projectId).is("cancelled_at",null).neq("status","cancelled").maybeSingle();
  if (!submission) return { error: "This active applicant was not found for the project." };
  const entry = {callback_note:callbackNote,offer_note:offerNote,updated_by:user.id,updated_at:new Date().toISOString()};
  const query = admin.from("audition_applicant_messages");
  const result = revision
    ? await query.update(entry).eq("submission_id",submissionId).eq("updated_at",revision).select("updated_at").maybeSingle()
    : await query.insert({ submission_id:submissionId,...entry }).select("updated_at").single();
  if (result.error || !result.data) {
    return { error: result.error?.code === "23505" || !result.error
      ? "Someone already updated these drafts. Refresh before saving over their changes."
      : "Could not save the applicant messages. No email was sent." };
  }
  revalidatePath(`/projects/${projectId}/auditions/callbacks`);
  return { success: "Draft messages saved. No email was sent.", revision: result.data.updated_at };
}
