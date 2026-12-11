import { SITE_URL } from "@/lib/config";
import { activeEmailTemplate } from "@/lib/email-template-catalog";
import { syncAssignmentGoogleAutomation } from "@/lib/google-group-automation";
import { removeProparedWelcomeLinks } from "@/lib/role-group-welcome-email";
import { renderTemplate,sendHtmlEmail } from "@/lib/outbound-email";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { syncAssignmentToPlaybillAsSystem } from "@/lib/playbill-sync";
import { firstAndLastName } from "@/lib/person-display-name";
import { assignmentConfirmationExempt, assignmentUsesStudentAcceptance } from "@/lib/assignment-lifecycle";
import { acceptsProjectOperations } from "@/lib/project-lifecycle-server";

export async function ensureRoleAcceptanceRequest(projectId:string, assignmentId:string, actorUserId:string|null, send=true, respectAutoSend=false){
  if (!await acceptsProjectOperations(projectId)) return {status:"paused",warnings:["Role acceptance is paused for this production."]};
  const admin=createSupabaseAdminClient();
  const {data:assignment,error}=await admin.from("role_assignments").select("id,person_id,status,is_guest_artist,people(full_name,preferred_name,email,person_type,is_siena_employee),project_roles(name,role_group,public_description),projects(title)").eq("id",assignmentId).eq("project_id",projectId).maybeSingle();
  if(error||!assignment) throw new Error(error?.message??"Assignment not found.");
  const person=assignment.people as unknown as {full_name:string;preferred_name:string;email:string;person_type:string;is_siena_employee:boolean}|null; const role=assignment.project_roles as unknown as {name:string;role_group:string;public_description:string}|null; const project=assignment.projects as unknown as {title:string}|null;
  if(assignmentConfirmationExempt({isGuestArtist:Boolean(assignment.is_guest_artist),isSienaEmployee:Boolean(person?.is_siena_employee)})){
    await admin.from("role_assignments").update({
      status: person?.is_siena_employee ? "accepted" : assignment.status,
      confirmation_status: "not_required",
      acceptance_required: false
    }).eq("id",assignmentId);
    await admin.from("role_acceptance_requests").update({status:"waived"}).eq("role_assignment_id",assignmentId).not("status","in","(accepted,declined,waived)");
    return {status:"not_required",warnings:[] as string[]};
  }
  if(person?.person_type!=="student") return {status:"not_required",warnings:[] as string[]};
  const type=role?.role_group==="cast"?"cast":"crew";
  const {data:template}=await admin.from("role_acceptance_templates").select("*").eq("template_type",type).eq("active",true).order("version",{ascending:false}).limit(1).maybeSingle();
  if(!template) throw new Error(`No active ${type} acceptance template is configured.`);
  const {data:projectSettings}=await admin.from("project_role_acceptance_settings").select("*").eq("project_id",projectId).maybeSingle();
  const [{data:conflictWindows},{data:conflictCalendar}]=await Promise.all([
    admin.from("project_conflict_windows").select("id,label,recurrence_type,day_of_week,event_date,starts_at,ends_at,call_type,max_call_minutes,collect_preferences,applies_to,required,instructions,schedule_category,location,include_in_audition").eq("project_id",projectId).eq("active",true).in("applies_to",[type,"all"]).order("sort_order").order("event_date").order("starts_at"),
    admin.from("project_conflict_calendars").select("starts_on,ends_on,excluded_dates").eq("project_id",projectId).maybeSingle()
  ]);
  const days=Number(projectSettings?.expires_days??14);
  let {data:request}=await admin.from("role_acceptance_requests").select("*").eq("role_assignment_id",assignmentId).maybeSingle();
  if (!request) {
    const customSections=type==="cast"?projectSettings?.cast_sections:projectSettings?.crew_sections;
    const customIntroduction=type==="cast"?projectSettings?.cast_introduction:projectSettings?.crew_introduction;
    const customCredits=type==="cast"?projectSettings?.cast_credit_options:projectSettings?.crew_credit_options;
    const snapshot = {
      name: template.name, type: template.template_type, version: template.version,
      introduction: customIntroduction || template.introduction,
      sections: Array.isArray(customSections) ? customSections : template.sections,
      credit_options: Array.isArray(customCredits) && customCredits.length ? customCredits : template.credit_options,
      project_title: project?.title ?? "Production",
      role_name: role?.name ?? "Role",
      role_description: role?.public_description ?? "",
      conflict_windows: conflictWindows ?? [],
      conflict_calendar: conflictCalendar ?? null,
      schedule: {
        rehearsals: type==="cast" ? String(projectSettings?.rehearsal_schedule??"") : "",
        tech_and_dress: String(projectSettings?.tech_schedule??""),
        performances_and_strike: String(projectSettings?.performance_schedule??""),
      },
    };
    const created=await admin.from("role_acceptance_requests").insert({project_id:projectId,role_assignment_id:assignmentId,person_id:assignment.person_id,template_id:template.id,template_snapshot:snapshot,created_by:actorUserId,expires_at:new Date(Date.now()+days*24*60*60*1000).toISOString()}).select("*").single();
    if(created.error||!created.data)throw new Error(created.error?.message??"Acceptance request could not be created.");
    request=created.data;
  }
  await admin.from("role_assignments").update({acceptance_required:true,onboarding_status:"acceptance_pending",confirmation_status:"not_sent",status:assignment.status==="draft"?"offered":assignment.status}).eq("id",assignmentId);
  if(!send||(respectAutoSend&&projectSettings?.auto_send===false)||["accepted","declined"].includes(String(request.status)))return {status:String(request.status),warnings:[] as string[]};
  if(respectAutoSend&&["sent","opened"].includes(String(request.status)))return {status:String(request.status),warnings:[] as string[]};
  if(!person?.email) return {status:"draft",warnings:["Add an email address before sending the acceptance form."]};
  const renewedExpiry=new Date(Date.now()+days*24*60*60*1000).toISOString();
  await admin.from("role_acceptance_requests").update({expires_at:renewedExpiry}).eq("id",request.id);
  const url=`${SITE_URL.replace(/\/+$/,"")}/role-acceptance/${request.public_token}`;
  const attendancePolicy=type==="cast"?"Attendance policy: Three unexcused absences may result in removal from the production. Each unexcused late arrival counts as one unexcused absence.":"Please review every required crew commitment and attendance expectation in your agreement.";const variables={person_name:person.preferred_name||person.full_name,project_title:project?.title??"Siena Theatre",role_name:role?.name??"a production participant",agreement_type:type,attendance_policy:attendancePolicy,role_acceptance_url:url,expires_in:`${days} day${days===1?"":"s"}`};const mailTemplate=await activeEmailTemplate("role_acceptance",projectId,role?.role_group??null);const subject=mailTemplate?renderTemplate(mailTemplate.subject_template,variables):`Role acceptance required: ${variables.project_title}`;const html=mailTemplate?renderTemplate(removeProparedWelcomeLinks(mailTemplate.body_template),variables,true):`<h1>${variables.project_title}</h1><p>Hello ${variables.person_name},</p><p>You have been selected as <strong>${variables.role_name}</strong>. Please complete the required ${type} agreement.</p><p><strong>${attendancePolicy}</strong></p><p><a href="${url}">Review and Accept My Role</a></p>`;
  try{await sendHtmlEmail({to:person.email,subject,html},{projectId});await admin.from("role_acceptance_requests").update({status:"sent",sent_at:new Date().toISOString()}).eq("id",request.id);await admin.from("role_assignments").update({confirmation_status:"sent"}).eq("id",assignmentId);return {status:"sent",warnings:[] as string[]};}catch(e){return {status:"draft",warnings:[e instanceof Error?e.message:"Acceptance email failed."]};}
}

export async function beginAssignmentOnboarding(projectId:string, assignmentId:string, actorUserId:string|null){
  if (!await acceptsProjectOperations(projectId)) return {status:"paused",warnings:["Onboarding is paused for this production."],deferPlaybill:true};
  const admin=createSupabaseAdminClient();const {data}=await admin.from("role_assignments").select("is_guest_artist,people(person_type,is_siena_employee)").eq("id",assignmentId).eq("project_id",projectId).maybeSingle();const person=data?.people as unknown as {person_type:string;is_siena_employee:boolean}|null;
  if(assignmentUsesStudentAcceptance({personType:String(person?.person_type??""),isGuestArtist:Boolean(data?.is_guest_artist),isSienaEmployee:Boolean(person?.is_siena_employee)})){const result=await ensureRoleAcceptanceRequest(projectId,assignmentId,actorUserId,true,true);return {...result,deferPlaybill:true};}
  const result=await syncAssignmentGoogleAutomation(projectId,assignmentId,actorUserId);return {status:"onboarding",warnings:result.warnings,deferPlaybill:false};
}

export async function completeAcceptedOnboarding(requestId:string){
  const admin=createSupabaseAdminClient(); const {data:req,error:requestError}=await admin.from("role_acceptance_requests").select("project_id,role_assignment_id,person_id,status").eq("id",requestId).maybeSingle(); if(requestError||!req)throw new Error(requestError?.message??"Acceptance request not found.");
  if(req.status!=="accepted")throw new Error("Only an accepted agreement can start onboarding.");
  if (!await acceptsProjectOperations(String(req.project_id))) throw new Error("Onboarding is paused for this production.");
  const activation=await admin.from("role_assignments").update({status:"accepted",confirmation_status:"accepted",onboarding_status:"onboarding",onboarding_checklist:{agreement_confirmed:true,google_group_checked:false,welcome_sent:false,publicity_prepared:false}}).eq("id",req.role_assignment_id).eq("project_id",req.project_id).eq("person_id",req.person_id).select("id").maybeSingle();
  if(activation.error || !activation.data)throw new Error(activation.error?.message ?? "The accepted assignment could not be updated.");
  const {data:person}=await admin.from("people").select("full_name,first_name,last_name,preferred_name,publicity_bio,publicity_headshot_url,publicity_profile_version").eq("id",req.person_id).maybeSingle();
  const credited=firstAndLastName(person??{});
  const pub=await admin.from("project_publicity_submissions").upsert({project_id:req.project_id,person_id:req.person_id,credited_name:credited,bio:person?.publicity_bio??"",headshot_url:person?.publicity_headshot_url??"",source_profile_version:Number(person?.publicity_profile_version??1),status:"draft",playbill_sync_status:"not_ready"},{onConflict:"project_id,person_id",ignoreDuplicates:true});
  const warnings:string[]=[]; if(pub.error)warnings.push(pub.error.message);
  try{await syncAssignmentToPlaybillAsSystem(String(req.project_id),String(req.role_assignment_id));}catch(e){warnings.push(`Playbill: ${e instanceof Error?e.message:"sync failed"}`);}
  try{const result=await syncAssignmentGoogleAutomation(String(req.project_id),String(req.role_assignment_id),null,true);warnings.push(...result.warnings);}catch(e){warnings.push(e instanceof Error?e.message:"Google Group onboarding failed.");}
  const {data:assignment}=await admin.from("role_assignments").select("google_group_sync_status,welcome_email_status").eq("id",req.role_assignment_id).maybeSingle();
  const completion=await admin.from("role_assignments").update({onboarding_status:warnings.length?"attention":"publicity_pending",onboarding_checklist:{agreement_confirmed:true,google_group_checked:["verified","missing"].includes(String(assignment?.google_group_sync_status)),google_group_status:assignment?.google_group_sync_status,welcome_sent:["sent","already_sent"].includes(String(assignment?.welcome_email_status)),publicity_prepared:!pub.error,attention:warnings}}).eq("id",req.role_assignment_id);
  if(completion.error)warnings.push(completion.error.message);
  return {warnings};
}
