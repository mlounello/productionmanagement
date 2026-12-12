import { createResourceAction } from "@/app/projects/[projectId]/production-book/actions";

type Option = {id:string;name:string};
type Resource = {
  id:string;name:string;url:string;description:string;category:string;sort_order:number;active:boolean;staff_only:boolean;
  audience_ids:string[];person_ids:string[];department:string;module?:string|null;
};

export function ProductionBookResourceForm({projectId,audiences,people,departments,resource,moduleChoices}: {
  projectId:string;audiences:Option[];people:Option[];departments:string[];resource?:Resource;
  /** Passed only once the module-mode database update exists; otherwise the field is not offered. */
  moduleChoices?:{value:string;label:string}[];
}) {
  return <form action={createResourceAction} className="stacked-form">
    <input type="hidden" name="projectId" value={projectId}/>
    {resource && <input type="hidden" name="id" value={resource.id}/>}
    <div className="form-row">
      <label className="field"><span>Name</span><input name="name" required maxLength={180} defaultValue={resource?.name}/></label>
      <label className="field"><span>URL</span><input type="url" name="url" required defaultValue={resource?.url}/></label>
    </div>
    <div className="form-row">
      <label className="field"><span>Category</span><input name="category" required maxLength={80} defaultValue={resource?.category ?? "General"}/></label>
      <label className="field"><span>Display order</span><input type="number" min={0} max={9999} name="sortOrder" defaultValue={resource?.sort_order ?? 0}/></label>
    </div>
    {moduleChoices && <label className="field"><span>Show this link in</span>
      <select name="module" defaultValue={resource?.module ?? ""}>
        <option value="">Links and materials (general list)</option>
        {moduleChoices.map(choice=><option key={choice.value} value={choice.value}>{choice.label}</option>)}
      </select>
      <small>Example: choose Updates to list a Google Drive folder of reports next to your announcements. It only appears there when that section is set to use outside links or both.</small>
    </label>}
    <label className="field"><span>Description</span><textarea name="description" rows={2} maxLength={2000} defaultValue={resource?.description}/></label>
    <label className="checkline"><input type="checkbox" name="staffOnly" defaultChecked={resource?.staff_only}/>Staff only</label>
    <p className="muted">Meeting minutes and rehearsal reports are staff-only. When linking from Drive, also restrict sharing in Drive.</p>
    <details open={Boolean(resource?.audience_ids.length || resource?.person_ids.length || resource?.department) || undefined}>
      <summary>Limit who can see this link</summary>
      <fieldset><legend>Audiences</legend>
        {audiences.map(audience=><label className="checkline" key={audience.id}>
          <input type="checkbox" name="audienceId" value={audience.id} defaultChecked={resource?.audience_ids.includes(audience.id)}/>{audience.name}
        </label>)}
      </fieldset>
      <label className="field"><span>Department</span><select name="department" defaultValue={resource?.department ?? ""}>
        <option value="">All departments</option>
        {departments.map(department=><option key={department}>{department}</option>)}
        {resource?.department && !departments.includes(resource.department) && <option>{resource.department}</option>}
      </select></label>
      {people.length>0 && <fieldset><legend>Specific people</legend>
        <div className="book-recipient-list">
          {people.map(person=><label className="checkline" key={person.id}>
            <input type="checkbox" name="resourcePersonId" value={person.id} defaultChecked={resource?.person_ids.includes(person.id)}/>{person.name}
          </label>)}
        </div>
      </fieldset>}
      <p className="muted">With Staff only cleared and no audience, department, or person selected, everyone with the Resources module can see this link. Each restriction you select must match.</p>
    </details>
    {resource && <label className="checkline"><input type="checkbox" name="active" defaultChecked={resource.active}/>Active resource</label>}
    <button>{resource ? "Save resource" : "Add resource"}</button>
  </form>;
}
