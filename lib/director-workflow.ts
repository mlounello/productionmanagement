export const directorSteps = [
  {id:"auditions",title:"Audition groups",description:"Check people in, record your own feedback, and agree on next steps."},
  {id:"invitations",title:"Prepare callbacks",description:"Confirm the callback session and draft invitations for the selected applicants."},
  {id:"callbacks",title:"Run callbacks",description:"Check in confirmed callbacks, take second-round notes, and agree on the cast."},
  {id:"offers",title:"Prepare offers",description:"Review proposed roles and prepare agreements. Nothing is sent from this step."},
  {id:"review",title:"Owner review & send",description:"Review the exact messages and send them when ready."},
] as const;

export type DirectorStep = (typeof directorSteps)[number]["id"];
export function directorStep(value?: string): DirectorStep {
  return directorSteps.find((step)=>step.id===value)?.id ?? "auditions";
}

/** Intimacy-only material is not pooled into the directing team's notes. */
export function canPoolDirectorReview(authorId:string,viewerId:string,permissions:Array<{user_id:string;reviewer_role:string;active:boolean}>) {
  if(authorId===viewerId)return true;
  const roles=permissions.filter((permission)=>permission.user_id===authorId);
  return !roles.some((permission)=>permission.reviewer_role==="intimacy_staff")
    || roles.some((permission)=>permission.active&&["director","production_manager"].includes(permission.reviewer_role));
}
