import { createAnnouncementAction } from "@/app/projects/[projectId]/production-book/actions";
import { productionDateTime } from "@/lib/production-operations";

type Announcement = {
  id: string; title: string; body: string; pinned: boolean; expires_at: string | null;
  status:string; audience_ids:string[]; person_ids:string[]; department:string;
};
export function ProductionBookAnnouncementForm({projectId,ann,people,audiences,zone,canPublish}: {
  projectId:string;ann?:Announcement;people:Array<{id:string;full_name:string}>;
  audiences:Array<{id:string;name:string}>;zone:string;canPublish:boolean;
}) {
  return <form action={createAnnouncementAction} className="stacked-form">
    <input type="hidden" name="projectId" value={projectId}/>{ann && <input type="hidden" name="id" value={ann.id}/>}
    <label className="field"><span>Title</span><input name="title" required maxLength={180} defaultValue={ann?.title}/></label>
    <label className="field"><span>Message</span><textarea name="body" required rows={4} maxLength={10000} defaultValue={ann?.body}/></label>
    <fieldset><legend>Limit to audiences</legend>{audiences.map(audience=><label className="checkline" key={audience.id}>
      <input type="checkbox" name="audienceId" value={audience.id} defaultChecked={ann?.audience_ids.includes(audience.id)}/>{audience.name}
    </label>)}</fieldset>
    <label className="field"><span>Department restriction</span><input name="department" defaultValue={ann?.department}/></label>
    <label className="field"><span>Individual participant restriction</span><select name="personId" multiple size={Math.max(2,Math.min(6,people.length))} defaultValue={ann?.person_ids ?? []}>
      {people.map(person=><option key={person.id} value={person.id}>{person.full_name}</option>)}
    </select><small>Leave empty for everyone who meets the audience and department restrictions.</small></label>
    <label className="field"><span>Expires in {zone}</span><input type="datetime-local" name="expiresAt" defaultValue={productionDateTime(ann?.expires_at ?? null,zone)}/></label>
    <label className="checkline"><input type="checkbox" name="pinned" defaultChecked={ann?.pinned}/>Pin announcement</label>
    <label className="field"><span>Save as</span><select name="status" defaultValue={ann?.status ?? "draft"}>
      <option value="draft">Draft</option>{canPublish && <><option value="published">Published</option>{ann && <option value="archived">Archived</option>}</>}</select>
    </label><button>{ann ? "Save announcement" : "Add announcement"}</button>
  </form>;
}
