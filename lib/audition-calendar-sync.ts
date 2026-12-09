import { ENABLE_GOOGLE_CALENDAR_SYNC, SITE_URL } from "@/lib/config";
import { directorWorkspacePath } from "@/lib/audition-workspace-routing";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { auditionCalendarAggregateStatus } from "@/lib/audition-calendar-status";
import { deleteGoogleCalendarEvent, getGoogleCalendarBridgeCapabilities, upsertGoogleCalendarEvent } from "@/lib/google-calendar-apps-script";

type SlotRow={id:string;starts_at:string;ends_at:string|null;google_calendar_event_id:string|null;audition_sessions:{title:string;location:string;project_id:string;session_type:string;archived_at:string|null}|null};
const uniqueEmails=(values:string[])=>Array.from(new Set(values.map((value)=>value.trim().toLowerCase()).filter((value)=>value.includes("@"))));

async function getSingleGroupCallbackSlot(projectId: string) {
  const now = new Date().toISOString();
  const { data, error } = await createSupabaseAdminClient().from("audition_slots")
    .select("id,slot_type,audition_sessions!inner(project_id,session_type,is_published,booking_mode,archived_at)")
    .eq("audition_sessions.project_id", projectId).eq("audition_sessions.session_type", "callback")
    .eq("audition_sessions.is_published", true).eq("audition_sessions.booking_mode", "self_book")
    .is("audition_sessions.archived_at", null).eq("status", "open")
    .or(`ends_at.gt.${now},and(ends_at.is.null,starts_at.gt.${now})`).limit(2);
  if (error) throw error;
  return data?.length === 1 && data[0].slot_type === "callback" ? String(data[0].id) : null;
}

async function groupCallbackGuestEmails(projectId: string, slotId: string) {
  const now = new Date().toISOString();
  const { data, error } = await createSupabaseAdminClient().from("callback_invitations")
    .select("audition_submissions!inner(applicant_email,cancelled_at,status)")
    .eq("project_id", projectId).is("audition_submissions.cancelled_at", null)
    .neq("audition_submissions.status", "cancelled")
    .or(`and(status.eq.invited,sent_at.not.is.null,or(expires_at.is.null,expires_at.gt.${now})),and(status.eq.booked,slot_id.eq.${slotId})`);
  if (error) throw error;
  const rows = data as unknown as Array<{ audition_submissions: { applicant_email: string } }> | null;
  return (rows ?? []).map(({ audition_submissions }) => audition_submissions.applicant_email);
}

export async function syncSingleGroupCallbackCalendar(projectId: string) {
  if (!ENABLE_GOOGLE_CALENDAR_SYNC) return null;
  const slotId = await getSingleGroupCallbackSlot(projectId);
  return slotId ? syncAuditionCalendarSlots(projectId, [slotId]) : null;
}

export async function removeRetiredAuditionCalendarEvents(projectId:string,scope:{sessionId:string}|{slotIds:string[]}) {
  const admin=createSupabaseAdminClient();
  const query=admin.from("audition_slots").select("id,google_calendar_event_id,audition_sessions!inner(project_id,archived_at)")
    .eq("audition_sessions.project_id",projectId).not("audition_sessions.archived_at","is",null).not("google_calendar_event_id","is",null);
  if("slotIds" in scope&&!scope.slotIds.length)return {removed:0,warnings:[] as string[]};
  const {data:slots,error}=await ("sessionId" in scope?query.eq("session_id",scope.sessionId):query.in("id",scope.slotIds));
  if(error)throw error;
  if(!slots?.length)return {removed:0,warnings:[] as string[]};
  const {data:settings,error:settingsError}=await admin.from("project_google_calendar_settings").select("calendar_id").eq("project_id",projectId).maybeSingle();
  if(settingsError)throw settingsError;
  if(!settings?.calendar_id)return {removed:0,warnings:["The original Google Calendar connection is needed to clear old events."]};
  let removed=0;
  const warnings:string[]=[];
  for(const slot of slots){
    const eventId=String(slot.google_calendar_event_id);
    try{
      // Older Calendar imports can reference one event from more than one slot.
      // Never delete it if a live block still owns a reference.
      const {data:other,error:lookupError}=await admin.from("audition_slots").select("id,audition_sessions!inner(archived_at)")
        .eq("google_calendar_event_id",eventId).neq("id",slot.id).is("audition_sessions.archived_at",null).limit(1);
      if(lookupError)throw lookupError;
      if(other?.length)throw new Error("An event is still shared with an active block. Check that event before removing it.");
      await deleteGoogleCalendarEvent(settings.calendar_id,eventId);
      const {error:clearError}=await admin.from("audition_slots").update({google_calendar_event_id:null,google_calendar_sync_status:"not_synced",google_calendar_sync_error:"",google_calendar_synced_at:new Date().toISOString()})
        .eq("id",slot.id).eq("google_calendar_event_id",eventId);
      if(clearError)throw clearError;
      removed++;
    }catch(error){
      const message=error instanceof Error?error.message:"Google Calendar could not be updated.";
      warnings.push(message);
      await admin.from("audition_slots").update({google_calendar_sync_status:"failed",google_calendar_sync_error:message}).eq("id",slot.id).eq("google_calendar_event_id",eventId);
    }
  }
  return {removed,warnings:[...new Set(warnings)]};
}

export async function syncAuditionCalendarSlots(projectId:string,slotIds:string[],options:{rediscoverVisibleEvents?:boolean}={}){
  const admin=createSupabaseAdminClient();
  if(!ENABLE_GOOGLE_CALENDAR_SYNC)return {status:"skipped" as const,warnings:[] as string[]};
  const uniqueSlotIds=Array.from(new Set(slotIds));
  if(!uniqueSlotIds.length)return {status:"skipped" as const,warnings:[] as string[]};
  const {data:settings,error:settingsError}=await admin.from("project_google_calendar_settings").select("enabled,calendar_id,invite_directorial_team,additional_guest_emails,audition_guests_can_see_guests").eq("project_id",projectId).maybeSingle();
  if(settingsError)throw settingsError;
  if(!settings?.enabled)return {status:"skipped" as const,warnings:[] as string[]};
  const capabilities=await getGoogleCalendarBridgeCapabilities();
  await admin.from("project_google_calendar_settings").update({bridge_version:capabilities.bridgeVersion}).eq("project_id",projectId);
  const [projectResult,slotsResult,directorialResult]=await Promise.all([
    admin.from("projects").select("title").eq("id",projectId).maybeSingle(),
    admin.from("audition_slots").select("id,starts_at,ends_at,google_calendar_event_id,audition_sessions!inner(title,location,project_id,session_type,archived_at)").in("id",uniqueSlotIds).eq("audition_sessions.project_id",projectId),
    settings.invite_directorial_team?admin.from("role_assignments").select("people(email),project_roles!inner(role_group)").eq("project_id",projectId).eq("project_roles.role_group","directorial_team").not("status","in","(declined,withdrawn)"):Promise.resolve({data:[]})
  ]);
  if(projectResult.error)throw projectResult.error;
  if(slotsResult.error)throw slotsResult.error;
  if("error" in directorialResult&&directorialResult.error)throw directorialResult.error;
  const project=projectResult.data;const slots=slotsResult.data;const directorial=directorialResult.data;
  const groupCallbackSlot = (slots as unknown as SlotRow[] | null)?.some((slot) => slot.audition_sessions?.session_type === "callback")
    ? await getSingleGroupCallbackSlot(projectId) : null;
  const staffEmails=(directorial??[]).map((row)=>String((row.people as unknown as {email?:string}|null)?.email??""));
  const warnings:string[]=settings.audition_guests_can_see_guests&&!capabilities.auditionGuestVisibility
    ?["Guest lists remain hidden until the Calendar Bridge is updated to version 4."]:[];
  const submissionResults=new Map<string,{failed:string[];synced:boolean}>();
  let successfulSlots=0;
  let failedSlots=0;
  for(const slot of (slots??[]) as unknown as SlotRow[]){
    if(slot.audition_sessions?.archived_at)continue;
    let submissionIds:string[]=[];
    try{
      const {data:bookings,error:bookingsError}=await admin.from("audition_submission_slots").select("submission_id,audition_submissions!inner(cancelled_at,applicant_email)").eq("slot_id",slot.id).is("audition_submissions.cancelled_at",null);
      if(bookingsError)throw bookingsError;
      submissionIds=(bookings??[]).map((row)=>String(row.submission_id));
      const applicantEmails=(bookings??[]).map((row)=>String((row.audition_submissions as unknown as {applicant_email?:string}|null)?.applicant_email??""));
      const invitedEmails = slot.id === groupCallbackSlot ? await groupCallbackGuestEmails(projectId, slot.id) : [];
      const guestEmails=uniqueEmails([...applicantEmails,...invitedEmails,...staffEmails,...((settings.additional_guest_emails??[]) as string[])]);
      if(!guestEmails.length){
        if(slot.google_calendar_event_id)await deleteGoogleCalendarEvent(settings.calendar_id,slot.google_calendar_event_id);
        await admin.from("audition_slots").update({google_calendar_event_id:null,google_calendar_sync_status:"not_synced",google_calendar_sync_error:"",google_calendar_synced_at:new Date().toISOString()}).eq("id",slot.id);
        continue;
      }
      const session=slot.audition_sessions;
      const fallbackEnd=new Date(new Date(slot.starts_at).getTime()+5*60_000).toISOString();
      const rosterUrl=new URL(directorWorkspacePath(projectId,session?.session_type==="callback"?"callbacks":"auditions",slot.id),SITE_URL);
      const description=`Audition appointment managed by Production Management. Please contact the production team if you need assistance.\n\nProduction staff only — view this slot’s roster (sign-in required): ${rosterUrl}`;
      const guestsCanSeeGuests=capabilities.auditionGuestVisibility&&settings.audition_guests_can_see_guests===true&&Boolean(session)&&session?.session_type!=="callback";
      const result=await upsertGoogleCalendarEvent({calendarId:settings.calendar_id,eventId:options.rediscoverVisibleEvents?null:slot.google_calendar_event_id,externalKey:`audition-slot:${slot.id}`,title:`${project?.title??"Production"} – ${session?.title??"Audition"}`,description,location:session?.location??"",startsAt:slot.starts_at,endsAt:slot.ends_at??fallbackEnd,guestEmails,guestsCanSeeGuests,retrySafe:capabilities.idempotentUpsert});
      await admin.from("audition_slots").update({google_calendar_event_id:String(result.eventId??slot.google_calendar_event_id??""),google_calendar_sync_status:"synced",google_calendar_sync_error:"",google_calendar_synced_at:new Date().toISOString()}).eq("id",slot.id);
      successfulSlots+=1;
      submissionIds.forEach((id)=>submissionResults.set(id,{failed:submissionResults.get(id)?.failed??[],synced:true}));
    }catch(error){failedSlots+=1;const message=error instanceof Error?error.message:"Calendar sync failed.";warnings.push(message);submissionIds.forEach((id)=>{const current=submissionResults.get(id)??{failed:[],synced:false};submissionResults.set(id,{...current,failed:[...current.failed,message]});});await admin.from("audition_slots").update({google_calendar_sync_status:"failed",google_calendar_sync_error:message,google_calendar_synced_at:new Date().toISOString()}).eq("id",slot.id);}
  }
  const syncedAt=new Date().toISOString();
  // If a block was retired while an upsert was in flight, its just-recorded ID
  // will be collected here. A later sync only retries cleanup, never upserts it.
  try{
    const cleanup=await removeRetiredAuditionCalendarEvents(projectId,{slotIds:uniqueSlotIds});
    warnings.push(...cleanup.warnings);
    if(cleanup.warnings.length)failedSlots++;
    successfulSlots+=cleanup.removed;
  }catch{warnings.push("Removed audition block calendar cleanup needs attention.");failedSlots++;}
  for(const [submissionId,result] of submissionResults){
    const errors=Array.from(new Set(result.failed));
    await admin.from("audition_submissions").update({google_calendar_sync_status:errors.length?(result.synced?"partial":"failed"):"synced",google_calendar_sync_error:errors.join(" "),google_calendar_synced_at:syncedAt}).eq("id",submissionId);
  }
  const uniqueWarnings=Array.from(new Set(warnings));
  return {status:auditionCalendarAggregateStatus(successfulSlots,failedSlots),warnings:uniqueWarnings,bridgeVersion:capabilities.bridgeVersion};
}

export async function syncAuditionSubmissionCalendar(submissionId:string,options:{rediscoverVisibleEvents?:boolean}={}){
  const admin=createSupabaseAdminClient();
  const {data:submission}=await admin.from("audition_submissions").select("project_id,audition_submission_slots(slot_id)").eq("id",submissionId).maybeSingle();
  if(!submission)return {status:"failed" as const,warnings:["Audition submission was not found for calendar sync."]};
  const result=await syncAuditionCalendarSlots(String(submission.project_id),((submission.audition_submission_slots??[]) as Array<{slot_id:string}>).map((row)=>row.slot_id),options);
  await admin.from("audition_submissions").update({google_calendar_sync_status:result.status,google_calendar_sync_error:result.warnings.join(" "),google_calendar_synced_at:new Date().toISOString()}).eq("id",submissionId);
  return result;
}
