import { confirmedProductionName } from "@/lib/production-display-name";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AuditionRoomControl } from "@/components/audition-room-control";
import { DirectorCallbackPanel } from "@/components/director-callback-panel";
import { DirectorCallbackDraft, DirectorCallbackSetup } from "@/components/director-callback-setup";
import { DirectorOffers } from "@/components/director-offers";
import { DirectorSendReview } from "@/components/director-send-review";
import type { DirectorReview } from "@/components/director-review-notes";
import { FeedbackBanner } from "@/components/ui/feedback-banner";
import { requireUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import type { AuditionRosterSlot } from "@/lib/audition-roster";
import { canPoolDirectorReview,directorStep,directorSteps } from "@/lib/director-workflow";
import { directorWorkspacePath } from "@/lib/audition-workspace-routing";
import { z } from "zod";

export const dynamic="force-dynamic";

type BookedSlot={id:string;session_id:string;starts_at:string;audition_sessions:{title:string;session_type:string}|null};
type ApplicantRow={
  id:string;person_id:string;applicant_email:string;audition_status:string;callback_status:string;callback_attendance:string;room_recommendation:string;
  answers?: {full_name?:unknown;preferred_name?:unknown};
  people:{display_name:string;full_name:string;preferred_name:string;email:string}|null;
  audition_submission_slots:Array<{audition_slots:BookedSlot|null}>;
  callback:{status:string;audition_slots:BookedSlot|null}|null;
};

const toSlot=(slot:BookedSlot):AuditionRosterSlot=>({id:slot.id,groupId:slot.session_id,startsAt:slot.starts_at,title:slot.audition_sessions?.title??"Audition"});
const applicantName=(row:ApplicantRow)=>[confirmedProductionName(row.people),row.people?.preferred_name, row.people?.full_name, row.answers?.full_name, row.answers?.preferred_name, row.applicant_email]
  .find((value): value is string=>typeof value==="string"&&Boolean(value.trim()))?.trim()??"Applicant";

async function DirectorRound({projectId,round,userId,selectedApplicant,selectedSlot}:{projectId:string;round:"auditions"|"callbacks";userId:string;selectedApplicant?:string;selectedSlot?:string}){
  const supabase=await createSupabaseServerClient();
  const [{data:roles,error:roleError},{data:members},{data:permissions,error:permissionError}]=await Promise.all([
    supabase.from("project_roles").select("id,name").eq("project_id",projectId).eq("role_group","cast").order("name"),
    supabase.from("project_memberships").select("user_id,people(display_name,full_name,preferred_name)").eq("project_id",projectId),
    supabase.from("audition_reviewer_permissions").select("user_id,reviewer_role,active").eq("project_id",projectId),
  ]);
  const roster:ApplicantRow[]=[];
  let failed=Boolean(roleError||permissionError);
  for(let from=0;!failed;from+=500){
    const {data,error}=await supabase.from("audition_submissions")
      .select("id,person_id,applicant_email,audition_status,callback_status,callback_attendance,room_recommendation,answers,people(display_name,full_name,preferred_name,email),audition_submission_slots(audition_slots(id,session_id,starts_at,audition_sessions(title,session_type))),callback:callback_invitations!callback_invitations_submission_id_fkey(status,audition_slots(id,session_id,starts_at,audition_sessions(title,session_type)))")
      .eq("project_id",projectId).is("cancelled_at",null).neq("status","cancelled").order("id").range(from,from+499);
    if(error){failed=true;break;}
    roster.push(...(data??[]) as unknown as ApplicantRow[]);
    if((data?.length??0)<500)break;
  }
  const active=round==="callbacks"?roster.filter((row)=>row.callback?.status==="booked"):roster;
  const names=new Map((members??[]).map((member)=>{
    const person=member.people as unknown as {full_name:string;preferred_name:string}|null;
    return [member.user_id,person?.preferred_name||person?.full_name||"Reviewer"];
  }));
  const readsByApplicant=new Map<string,string[]>();
  const reviewsByApplicant=new Map<string,DirectorReview[]>();
  for(let i=0;!failed&&i<active.length;i+=50){
    const ids=active.slice(i,i+50).map((row)=>row.id);
    const [reads,reviews]=await Promise.all([
      supabase.from("audition_character_reads").select("submission_id,project_role_id").in("submission_id",ids),
      supabase.from("audition_reviews").select("submission_id,reviewer_user_id,notes,recommendation,callback_notes,callback_recommendation").in("submission_id",ids).order("updated_at"),
    ]);
    if(reads.error||reviews.error){failed=true;break;}
    for(const read of reads.data??[])readsByApplicant.set(read.submission_id,[...(readsByApplicant.get(read.submission_id)??[]),read.project_role_id]);
    for(const review of (reviews.data??[]).filter((row)=>canPoolDirectorReview(row.reviewer_user_id,userId,permissions??[])))reviewsByApplicant.set(review.submission_id,[...(reviewsByApplicant.get(review.submission_id)??[]),{
      reviewer:names.get(review.reviewer_user_id)??"Reviewer",own:review.reviewer_user_id===userId,notes:review.notes,recommendation:review.recommendation,
      callbackNotes:review.callback_notes,callbackRecommendation:review.callback_recommendation,
    }]);
  }
  if(failed)return <p className="setup-warning" role="alert">The roster or reviews could not be loaded. Refresh or contact production management.</p>;
  if(!active.length)return <section className="panel"><p>{round==="callbacks"?"Confirmed applicants appear here when they book their callback.":"No active applicants yet."}</p></section>;
  const applicants=active.map((row)=>({
    id:row.id,personId:row.person_id,name:applicantName(row),email:row.applicant_email||row.people?.email||"",
    auditionStatus:round==="callbacks"?row.callback_attendance:row.audition_status,
    recommendation:row.room_recommendation??"",readRoleIds:readsByApplicant.get(row.id)??[],
    reviews:reviewsByApplicant.get(row.id)??[],
    slots:round==="callbacks"?(row.callback?.audition_slots?[toSlot(row.callback.audition_slots)]:[]):row.audition_submission_slots.flatMap(({audition_slots:slot})=>
      slot&&slot.audition_sessions?.session_type!=="callback"?[toSlot(slot)]:[]).sort((a,b)=>a.startsAt.localeCompare(b.startsAt)),
  }));
  return <AuditionRoomControl projectId={projectId} applicants={applicants} roles={roles??[]} round={round} selectedApplicant={selectedApplicant} selectedSlot={selectedSlot}/>;
}

async function InvitationStep({projectId}:{projectId:string}){
  const supabase=await createSupabaseServerClient();
  const rows:Pick<ApplicantRow,"person_id"|"people"|"applicant_email"|"room_recommendation"|"callback_status"|"answers">[]=[];
  for(let from=0; ;from+=500){
    const {data,error}=await supabase.from("audition_submissions").select("person_id,applicant_email,room_recommendation,callback_status,answers,people(display_name,full_name,preferred_name)")
      .eq("project_id",projectId).is("cancelled_at",null).neq("status","cancelled").order("id").range(from,from+499);
    if(error)return <p className="setup-warning" role="alert">The invitation roster could not be loaded.</p>;
    rows.push(...(data??[]) as unknown as typeof rows);
    if((data?.length??0)<500)break;
  }
  const options=new Map<string,{personId:string;name:string;recommended:boolean}>();
  for(const row of rows){
    if(!row.person_id||["invited","declined"].includes(row.callback_status))continue;
    const recommended=row.room_recommendation==="callback"||row.callback_status==="recommended";
    options.set(row.person_id,{personId:row.person_id,name:applicantName(row as ApplicantRow),recommended:recommended||Boolean(options.get(row.person_id)?.recommended)});
  }
  return <div className="stacked-form">
    <DirectorCallbackSetup projectId={projectId}/>
    <DirectorCallbackPanel projectId={projectId}/>
    <DirectorCallbackDraft projectId={projectId} applicants={[...options.values()].sort((a,b)=>a.name.localeCompare(b.name))}/>
  </div>;
}

export default async function AuditionControlPage({params,searchParams}:{
  params:Promise<{projectId:string}>;
  searchParams?:Promise<{step?:string;slot?:string;applicant?:string;campaign?:string;success?:string;error?:string}>;
}){
  const {projectId}=await params;
  const query=await searchParams;
  if(!z.string().uuid().safeParse(projectId).success)notFound();
  const selectedSlot=z.string().uuid().safeParse(query?.slot).data;
  const step=directorStep(query?.step);
  const user=await requireUser(step==="auditions"||step==="callbacks"?directorWorkspacePath(projectId,step,selectedSlot):`/projects/${projectId}/auditions/control?step=${step}`);
  const supabase=await createSupabaseServerClient();
  const [{data:project},{data:allowed},{data:role},{data:projectManager},{data:appManager}]=await Promise.all([
    supabase.from("projects").select("id,title").eq("id",projectId).maybeSingle(),
    supabase.rpc("can_manage_auditions",{target_project_id:projectId}),
    supabase.rpc("get_user_role"),
    supabase.rpc("has_project_role",{target_project_id:projectId,allowed_roles:["project_manager","producer"]}),
    supabase.rpc("has_app_role",{allowed_roles:["admin","producer"]}),
  ]);
  if(!project||!allowed)return <section className="page"><div className="panel"><h1>Audition access required</h1><p>Sign in with the email address that received your ProdMind audition invitation. If you still can’t open the roster, ask production management to check your audition access.</p><Link href="/audition-workspaces">My audition workspaces</Link></div></section>;
  const index=directorSteps.findIndex((item)=>item.id===step);
  const current=directorSteps[index]!;
  const href=(id:string)=>`/projects/${projectId}/auditions/control?step=${id}`;
  return <div className="page workspace-page audition-control-page">
    <header className="page-header"><div><p className="eyebrow">{project.title}</p><h1>Director Workspace</h1>
      <p className="muted">From the first audition through the final offer. Your work stays saved when you switch steps.</p></div>
      <div className="top-actions">
        <Link className="button secondary" href={`/projects/${projectId}/auditions/control/availability?from=${step}`}>Casting availability</Link>
        <Link className="button secondary" href="/audition-workspaces">My audition workspaces</Link>
        <Link className="button secondary" href={`/projects/${projectId}/auditions${projectManager||appManager?"":"#review"}`}>{projectManager||appManager?"Applicant records & settings":"Application details"}</Link>
      </div>
    </header>
    <nav aria-label="Director workflow" className="director-stepper"><ol>{directorSteps.map((item,i)=>
      <li key={item.id}><Link href={href(item.id)} aria-current={item.id===step?"step":undefined}><span>{i+1}</span>{item.title}</Link></li>)}</ol></nav>
    <div className="director-step-heading"><p className="eyebrow">Step {index+1} of {directorSteps.length}</p><h2>{current.title}</h2><p className="muted">{current.description}</p></div>
    <FeedbackBanner error={query?.error} success={query?.success}/>
    {step==="auditions"||step==="callbacks"?<DirectorRound key={`${step}:${selectedSlot??""}`} projectId={projectId} round={step} userId={user.id} selectedApplicant={query?.applicant} selectedSlot={selectedSlot}/>:
      step==="invitations"?<InvitationStep projectId={projectId}/>:
      step==="offers"?<DirectorOffers projectId={projectId} title={project.title}/>:
      <DirectorSendReview projectId={projectId} owner={role==="owner"} campaignId={query?.campaign}/>}
    <footer className="form-actions director-step-footer">
      {index>0?<Link className="button secondary" href={href(directorSteps[index-1]!.id)}>Back: {directorSteps[index-1]!.title}</Link>:null}
      {index<directorSteps.length-1?<Link className="button" href={href(directorSteps[index+1]!.id)}>Next: {directorSteps[index+1]!.title}</Link>:null}
    </footer>
  </div>;
}
