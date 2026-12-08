import { queueBookNoticeAction } from "@/app/projects/[projectId]/production-book/operations/actions";

type Item = {id:string;kind:string;title:string};
type Recipient = {person_id:string;full_name:string;revision:number};

export function ProductionBookNoticeForm({projectId,items,selected,recipients}: {
  projectId:string;items:Item[];selected:Item|undefined;recipients:Recipient[];
}) {
  return <div className="stacked-form">
    <form className="form-row">
      <input type="hidden" name="tab" value="notices"/>
      <label className="field"><span>Published item</span>
        <select name="noticeChoice" defaultValue={selected ? `${selected.kind}:${selected.id}` : ""} required>
          <option value="">Choose an item</option>
          {items.map(row=><option key={`${row.kind}:${row.id}`} value={`${row.kind}:${row.id}`}>{row.title}</option>)}
        </select>
      </label>
      <button disabled={!items.length}>Review eligible recipients</button>
    </form>
    {selected && (recipients.length ? <form action={queueBookNoticeAction} className="stacked-form">
      <input type="hidden" name="projectId" value={projectId}/>
      <input type="hidden" name="kind" value={selected.kind}/>
      <input type="hidden" name="item" value={selected.id}/>
      <input type="hidden" name="revision" value={recipients[0].revision}/>
      <fieldset><legend>Recipients for {selected.title}</legend>
        <p className="muted">Select up to 80 eligible participants.</p>
        <div className="book-recipient-list">{recipients.map(person=><label className="checkline" key={person.person_id}>
          <input type="checkbox" name="recipient" value={person.person_id}/>{person.full_name}
        </label>)}</div>
      </fieldset>
      <label className="checkline"><input type="checkbox" required name="confirmSend"/>Queue an email notice for these recipients.</label>
      <button>Queue email notice</button>
    </form> : <p>No accepted participants with email addresses can see this version.</p>)}
  </div>;
}
