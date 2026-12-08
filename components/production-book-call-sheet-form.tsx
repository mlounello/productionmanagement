import { createCallSheetAction } from "@/app/projects/[projectId]/production-book/actions";

type Option = {id:string;name:string};
type CallSheet = {id:string;sheet_date:string;title:string;notes:string;updated_at:string;audience_ids:string[];resource_ids:string[];announcement_ids:string[]};

export function ProductionBookCallSheetForm({projectId,audiences,resources,announcements,canPublish,sheet}: {
  projectId:string;audiences:Option[];resources:Option[];announcements:Option[];canPublish:boolean;sheet?:CallSheet;
}) {
  return <form action={createCallSheetAction} className="stacked-form">
    <input type="hidden" name="projectId" value={projectId}/>
    {sheet && <>
      <input type="hidden" name="sheetId" value={sheet.id}/><input type="hidden" name="sheetDate" value={sheet.sheet_date}/>
      <input type="hidden" name="sheetVersion" value={sheet.updated_at}/>
    </>}
    <div className="form-row">
      {!sheet && <label className="field"><span>Date</span><input required type="date" name="sheetDate"/></label>}
      <label className="field"><span>Title</span><input required name="title" maxLength={180} defaultValue={sheet?.title} placeholder="Daily Call Sheet"/></label>
    </div>
    <label className="field"><span>Day-specific notes</span><textarea name="notes" rows={4} maxLength={10000} defaultValue={sheet?.notes}/></label>
    <fieldset><legend>Audiences (leave empty for the whole production)</legend>
      {audiences.map(audience=><label className="checkline" key={audience.id}>
        <input type="checkbox" name="audienceId" value={audience.id} defaultChecked={sheet?.audience_ids.includes(audience.id)}/>{audience.name}
      </label>)}
    </fieldset>
    {(resources.length>0 || announcements.length>0) && <details open={Boolean(sheet?.resource_ids.length || sheet?.announcement_ids.length) || undefined}>
      <summary>Include announcements and resources</summary>
      {resources.length>0 && <fieldset><legend>Resources</legend><div className="book-recipient-list">
        {resources.map(resource=><label className="checkline" key={resource.id}>
          <input type="checkbox" name="resourceId" value={resource.id} defaultChecked={sheet?.resource_ids.includes(resource.id)}/>{resource.name}
        </label>)}
      </div></fieldset>}
      {announcements.length>0 && <fieldset><legend>Announcements</legend><div className="book-recipient-list">
        {announcements.map(item=><label className="checkline" key={item.id}>
          <input type="checkbox" name="announcementId" value={item.id} defaultChecked={sheet?.announcement_ids.includes(item.id)}/>{item.name}
        </label>)}
      </div></fieldset>}
    </details>}
    <label className="field"><span>Save as</span><select name="status">
      <option value="draft">Draft</option>{canPublish && <option value="published">Published</option>}
    </select></label>
    <button>Save call sheet</button>
  </form>;
}
