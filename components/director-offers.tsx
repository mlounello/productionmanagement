import { CastingWorkspace } from "@/components/casting-workspace";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import type { CastingDraft, CastingPerson, CastingRole, CastingAssignment } from "@/lib/casting-drafts";

export async function DirectorOffers({projectId,title}:{projectId:string;title:string}){
  const supabase=await createSupabaseServerClient();
  const {data:allowed}=await supabase.rpc("can_manage_auditions",{target_project_id:projectId});
  if(!allowed)return null;
  const [drafts,roles,assignments,applicants]=await Promise.all([
    supabase.from("casting_drafts").select("*").eq("project_id",projectId).in("status",["draft","withdrawn"]).order("created_at"),
    supabase.from("project_roles").select("id,name,role_group,allows_multiple_assignments,assignment_capacity").eq("project_id",projectId).eq("role_group","cast").order("name"),
    supabase.from("role_assignments").select("person_id,role_id,status").eq("project_id",projectId),
    supabase.from("audition_submissions").select("person_id,people(id,full_name,email,person_type)").eq("project_id",projectId).is("cancelled_at",null).neq("status","cancelled"),
  ]);
  if([drafts,roles,assignments,applicants].some((result)=>result.error))return <p className="setup-warning" role="alert">Offer drafts could not be loaded. Contact production management.</p>;
  const people=[...new Map((applicants.data??[]).flatMap((row)=>{
    const person=row.people as unknown as CastingPerson|null;
    return person?[[person.id,person] as const]:[];
  })).values()].sort((a,b)=>a.full_name.localeCompare(b.full_name));
  const activeIds=new Set(people.map((person)=>person.id));
  const roleIds=new Set((roles.data??[]).map((role)=>role.id));
  const activeDrafts=(drafts.data??[]).filter((draft)=>activeIds.has(draft.person_id)&&roleIds.has(draft.role_id)) as CastingDraft[];
  const offerStates:Record<string,string>={};
  if(activeDrafts.length){
    const draftById=new Map(activeDrafts.map((draft)=>[draft.id,draft]));
    const {data:offers,error}=await createSupabaseAdminClient().from("casting_offers").select("draft_id,draft_revision,status,delivery_status,expires_at")
      .eq("project_id",projectId).neq("status","superseded");
    if(error)return <p className="setup-warning" role="alert">Offer preparation status could not be loaded. Please retry before preparing or changing drafts.</p>;
    for(const offer of offers??[]){
      if(draftById.get(offer.draft_id)?.revision!==offer.draft_revision)continue;
      offerStates[offer.draft_id]=offer.status!=="prepared"||offer.delivery_status==="sent"?"Issued":
        offer.delivery_status!=="not_sent"?"Delivery in review":Date.parse(offer.expires_at)<=Date.now()?"Expired · edit to prepare again":"Ready for owner review";
    }
  }
  return <CastingWorkspace projectId={projectId} projectTitle={title}
    drafts={activeDrafts} offerStates={offerStates}
    people={people} roles={(roles.data??[]) as CastingRole[]} assignments={(assignments.data??[]) as CastingAssignment[]}
    applicantIds={people.map((person)=>person.id)} directorMode/>;
}
