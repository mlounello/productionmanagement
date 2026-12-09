"use client";

import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { auditionRosterDate,auditionRosterMatches, auditionRosterSlotLabel, type AuditionRosterSlot } from "@/lib/audition-roster";
import { AuditionRosterFilters } from "@/components/audition-roster-filters";
import { DirectorReviewNotes, type DirectorReview } from "@/components/director-review-notes";

type Applicant = {
  id: string;
  personId?: string;
  name: string;
  email: string;
  auditionStatus: string;
  recommendation: string;
  readRoleIds: string[];
  slots: AuditionRosterSlot[];
  reviews: DirectorReview[];
};

type Role = { id: string; name: string };

const recommendations = [
  ["", "No decision"],
  ["callback", "Callback"],
  ["consider", "Consider"],
  ["cast", "Cast"],
  ["not_cast", "Do not cast"],
  ["discuss", "Needs discussion"]
] as const;

export function AuditionRoomControl({ projectId, applicants: initial, roles, round="auditions", selectedApplicant, selectedSlot }: { projectId: string; applicants: Applicant[]; roles: Role[]; round?:"auditions"|"callbacks"; selectedApplicant?:string; selectedSlot?:string }) {
  const [applicants, setApplicants] = useState(initial);
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [date, setDate] = useState("");
  const [slotId, setSlotId] = useState(selectedSlot ?? "");
  const [groupId,setGroupId]=useState("");
  const [openApplicant,setOpenApplicant]=useState(selectedApplicant??"");
  const slots = useMemo(() => initial.flatMap((applicant) => applicant.slots), [initial]);
  const savedReviews=useMemo(()=>new Map(initial.map((applicant)=>[applicant.id,applicant.reviews])),[initial]);
  const groups=[...new Map(slots.flatMap((slot)=>slot.groupId?[[slot.groupId,`${slot.title} · ${auditionRosterDate(slot.startsAt)}`] as const]:[])).entries()].sort((a,b)=>a[1].localeCompare(b[1]));

  const visible = useMemo(() => applicants.filter((applicant) => {
    const matchesQuery = `${applicant.name} ${applicant.email} ${applicant.slots.map(auditionRosterSlotLabel).join(" ")}`.toLowerCase().includes(query.toLowerCase());
    const matchesFilter = filter === "all"
      || (filter === "arrived" && ["checked_in", "auditioned"].includes(applicant.auditionStatus))
      || (filter === "waiting" && applicant.auditionStatus === "registered")
      || applicant.recommendation === filter;
    return matchesQuery && matchesFilter && auditionRosterMatches(applicant.slots,date,slotId,groupId);
  }).sort((a,b) => {
    const time = (row: Applicant) => row.slots.find((slot) => auditionRosterMatches([slot],date,slotId,groupId))?.startsAt ?? "\uffff";
    return time(a).localeCompare(time(b)) || a.name.localeCompare(b.name);
  }), [applicants, filter, query, date, slotId,groupId]);

  async function patch(submissionId: string, body: Record<string, unknown>) {
    const key = `${submissionId}:${Object.keys(body)[0]}`;
    setSaving((current) => ({ ...current, [key]: true }));
    setErrors((current) => ({ ...current, [submissionId]: "" }));
    const response = await fetch(`/api/projects/${projectId}/audition-room/${submissionId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    const payload = await response.json().catch(() => ({}));
    setSaving((current) => ({ ...current, [key]: false }));
    if (!response.ok) {
      setErrors((current) => ({ ...current, [submissionId]: payload.error || "The update could not be saved." }));
      throw new Error(payload.error || "Save failed");
    }
  }

  async function setAttendance(submissionId: string, checked: boolean) {
    const before = applicants;
    setApplicants((rows) => rows.map((row) => row.id === submissionId ? { ...row, auditionStatus: checked ? "checked_in" : "registered" } : row));
    try { await patch(submissionId, { [round==="callbacks"?"callbackAttendance":"auditionStatus"]: checked ? "checked_in" : "registered" }); }
    catch { setApplicants(before); }
  }

  async function setRecommendation(submissionId: string, recommendation: string) {
    const before = applicants;
    const applicant=applicants.find(row=>row.id===submissionId);const roleIds=applicant?.readRoleIds??[];
    if(recommendation==="cast"&&!roleIds.length){setErrors(current=>({...current,[submissionId]:"Select at least one role before marking this applicant Cast."}));return;}
    setApplicants((rows) => rows.map((row) => row.id === submissionId ? { ...row, recommendation } : row));
    try { await patch(submissionId, { recommendation,roleIds }); }
    catch { setApplicants(before); }
  }

  async function setRead(submissionId: string, roleId: string, checked: boolean) {
    const before = applicants;
    const applicant=applicants.find(row=>row.id===submissionId);const roleIds=checked?[...new Set([...(applicant?.readRoleIds??[]),roleId])]:(applicant?.readRoleIds??[]).filter(id=>id!==roleId);
    if(applicant?.recommendation==="cast"&&!roleIds.length){setErrors(current=>({...current,[submissionId]:"A Cast decision must keep at least one selected role. Choose another role before removing this one."}));return;}
    setApplicants((rows) => rows.map((row) => row.id === submissionId
      ? { ...row, readRoleIds: roleIds }
      : row));
    try { await patch(submissionId, applicant?.recommendation==="cast"?{recommendation:"cast",roleIds}:{ roleId, read: checked }); }
    catch { setApplicants(before); }
  }

  return <div className="audition-room">
    {slotId && slotId===selectedSlot ? <div className="form-actions">
      <p className="muted">{slots.some((slot)=>slot.id===slotId)?"Showing applicants booked for the linked calendar slot.":"No current bookings for this calendar slot."}</p>
      <button type="button" className="button secondary" onClick={()=>setSlotId("")}>Show full roster</button>
    </div> : null}
    <div className="audition-room-toolbar">
      <label className="field"><span>Find applicant</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, email, or audition time"/></label>
      <label className="field"><span>Show</span><select value={filter} onChange={(event) => setFilter(event.target.value)}>
        <option value="all">Everyone</option><option value="waiting">Not checked in</option><option value="arrived">Checked in / auditioned</option>
        {recommendations.slice(1).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      <label className="field"><span>{round==="callbacks"?"Callback group":"Audition group"}</span><select value={groupId} onChange={(event)=>{setGroupId(event.target.value);setDate("");setSlotId("");}}><option value="">All groups</option>{groups.map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
      <AuditionRosterFilters slots={groupId?slots.filter((slot)=>slot.groupId===groupId):slots} date={date} slotId={slotId} setDate={setDate} setSlotId={setSlotId} eventName={round==="callbacks"?"Callback":"Audition"} />
      <p className="muted audition-room-save-note">Use <strong>Review notes</strong> for your own feedback. The <strong>Team decision</strong> is shared; choosing Cast creates an offer draft for each selected role. Nothing sends from here.</p>
    </div>
    <div className="audition-room-table-wrap">
      <table className="audition-room-table">
        <thead><tr><th className="audition-room-name">Applicant</th><th>Checked in</th>{roles.map((role) => <th key={role.id}>{role.name}</th>)}<th className="audition-room-decision">Team decision</th></tr></thead>
        <tbody>{visible.map((applicant) => <Fragment key={applicant.id}><tr>
          <th scope="row"><strong>{applicant.name}</strong>{applicant.slots.length ? applicant.slots.map((slot) => <span key={slot.id}>{auditionRosterSlotLabel(slot)}</span>) : <span>No slot booked</span>}{errors[applicant.id] ? <small className="field-error" role="alert">{errors[applicant.id]}</small> : null}
            {applicant.personId ? <Link className="compact-button" href={`/projects/${projectId}/auditions/control/availability?${new URLSearchParams({ roster: round === "callbacks" ? "callbacks" : "applicants", person: applicant.personId, from: round })}`}>
              Availability<span className="sr-only"> for {applicant.name}</span>
            </Link> : null}
            <button type="button" className="secondary compact-button" aria-label={`Review notes for ${applicant.name}`} aria-controls={`director-review-${applicant.id}`} aria-expanded={openApplicant===applicant.id} onClick={()=>setOpenApplicant(openApplicant===applicant.id?"":applicant.id)}>Review notes{savedReviews.get(applicant.id)?.length?` (${savedReviews.get(applicant.id)?.length})`:""}</button>
          </th>
          <td><label className="room-check"><input type="checkbox" aria-label={`Check in ${applicant.name}`} checked={["checked_in", "auditioned"].includes(applicant.auditionStatus)} disabled={saving[`${applicant.id}:${round==="callbacks"?"callbackAttendance":"auditionStatus"}`]} onChange={(event) => void setAttendance(applicant.id, event.target.checked)}/><span aria-hidden="true">✓</span></label></td>
          {roles.map((role) => <td key={role.id}><label className="room-check"><input type="checkbox" aria-label={`${applicant.name}: ${role.name}`} checked={applicant.readRoleIds.includes(role.id)} disabled={saving[`${applicant.id}:roleId`]||saving[`${applicant.id}:recommendation`]} onChange={(event) => void setRead(applicant.id, role.id, event.target.checked)}/><span aria-hidden="true">✓</span></label></td>)}
          <td><select aria-label={`Team decision for ${applicant.name}`} className={`room-decision room-decision-${applicant.recommendation || "none"}`} value={applicant.recommendation} disabled={saving[`${applicant.id}:recommendation`]} onChange={(event) => void setRecommendation(applicant.id, event.target.value)}>{recommendations.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></td>
        </tr>{openApplicant===applicant.id?<tr id={`director-review-${applicant.id}`} className="director-review-row"><td colSpan={roles.length+3}><DirectorReviewNotes projectId={projectId} submissionId={applicant.id} reviews={savedReviews.get(applicant.id)??[]} round={round}/></td></tr>:null}</Fragment>)}</tbody>
      </table>
    </div>
    {!visible.length ? <p className="empty-state">No applicants match this view.</p> : null}
  </div>;
}
