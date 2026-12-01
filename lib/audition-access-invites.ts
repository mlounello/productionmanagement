import { createProfileAccessUrl } from "@/lib/profile-access-links";
import { sendHtmlEmail } from "@/lib/outbound-email";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { SITE_URL } from "@/lib/config";
import { directorWorkspacePath } from "@/lib/audition-workspace-routing";

const escape=(value:unknown)=>String(value??"").replace(/[&<>"']/g,(character)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[character]??character));

export async function sendAuditionAccessInvite(input: { projectId: string; personId: string; reviewerRole: string; actorUserId: string }) {
  const admin = createSupabaseAdminClient();
  const [{ data: person }, { data: project }] = await Promise.all([
    admin.from("people").select("id,full_name,preferred_name,email,auth_user_id").eq("id", input.personId).maybeSingle(),
    admin.from("projects").select("title").eq("id", input.projectId).maybeSingle(),
  ]);
  if (!person || !project) throw new Error("The person or project could not be found.");
  const account = person.auth_user_id ? await admin.auth.admin.getUserById(person.auth_user_id) : null;
  if (account?.error) throw new Error("The connected sign-in account could not be checked.");
  const email = String(account ? account.data.user?.email : person.email ?? "").trim().toLowerCase();
  if (!email) throw new Error("Add an email address before sending audition access.");
  const director = ["director", "production_manager"].includes(input.reviewerRole);
  const destination = director ? directorWorkspacePath(input.projectId) :
    `/projects/${input.projectId}/auditions${input.reviewerRole === "stage_manager" ? "/callbacks" : "#review"}`;
  const directory = new URL("/audition-workspaces", SITE_URL);
  const accessUrl = person.auth_user_id
    ? new URL(destination, SITE_URL).toString()
    : (await createProfileAccessUrl({ id: String(person.id), email }, input.actorUserId, destination)).url;
  const subject = `Your ProdMind audition access · ${project.title}`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#24352e">
    <h1 style="color:#006b54">Audition access for ${escape(project.title)}</h1>
    <p>Hello ${escape(person.preferred_name || person.full_name)},</p>
    <p>You have been assigned <strong>${escape(input.reviewerRole.replace(/_/g, " "))}</strong> access for <strong>${escape(project.title)}</strong>.</p>
    ${director ? "<p>Use the Director Workspace to see who signed up, filter by date or time slot, and leave review notes. Calendar invitations keep guest lists private.</p>" : ""}
    <p style="margin:32px 0"><a href="${escape(accessUrl)}" style="background:#006b54;color:#fff;padding:14px 22px;border-radius:6px;text-decoration:none;font-weight:bold">${director ? "Open Director Workspace" : "Open Auditions"}</a></p>
    <p>${person.auth_user_id ? "If prompted, sign in with the email address that received this message." : "Choose Continue to activate your access. This private link expires in 7 days and should not be forwarded."}</p>
    <p>For future visits, bookmark <a href="${escape(directory)}">My audition workspaces</a>.</p>
    <p>Siena Theatre Production Management</p>
  </div>`;
  // A provider timeout may still result in delivery. Leave a one-time link valid until it expires.
  const sent = await sendHtmlEmail({ to: email, subject, html }, { projectId: input.projectId });
  await admin.from("email_messages").insert({
    project_id: input.projectId, person_id: input.personId, message_type: "audition_access_invite", to_email: email,
    subject, body: "Project audition access notification", status: "sent", provider_message_id: sent.id,
    sent_at: new Date().toISOString(), created_by: input.actorUserId,
  });
  return { email };
}
