import "server-only";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { acceptsProjectOperations } from "@/lib/project-lifecycle-server";

const uuid = z.string().uuid();
type ApplicantForm = { id: string; title: string; status: string; closes_at: string | null; allow_reschedule: boolean; allow_cancel: boolean; updated_at: string };

export async function getApplicantAudition(formToken: string, accessToken: string) {
  if (!uuid.safeParse(formToken).success || !uuid.safeParse(accessToken).success) return null;
  const { data, error } = await createSupabaseAdminClient().from("audition_submissions")
    .select("id,project_id,person_id,answers,applicant_email,updated_at,status,audition_status,cancelled_at,form:audition_forms!inner(id,title,status,closes_at,allow_reschedule,allow_cancel,updated_at,public_token),audition_submission_slots(field_key,slot_id,audition_slots(session_id,starts_at,ends_at,capacity,label,slot_type,audition_sessions(title,location,booking_category))),audition_files(field_key,file_name)")
    .eq("applicant_token", accessToken).eq("form.public_token", formToken).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const form = data.form as unknown as ApplicantForm;
  const active = data.status === "submitted" && data.audition_status === "registered" && !data.cancelled_at;
  const open = form.status === "published" && (!form.closes_at || Date.parse(form.closes_at) > Date.now()) && await acceptsProjectOperations(data.project_id);
  return { ...data, form, active, open, answers: data.answers as Record<string, unknown> };
}
