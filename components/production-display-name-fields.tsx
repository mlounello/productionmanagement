"use client";

import { useState } from "react";
import { formatProductionDisplayName } from "@/lib/production-display-name";

export function ProductionDisplayNameFields({initialFirst="",initialLast="",staffEntry=false}: {
  initialFirst?:string;initialLast?:string;staffEntry?:boolean;
}) {
  const [first,setFirst]=useState(initialFirst);
  const [last,setLast]=useState(initialLast);
  const [oneName,setOneName]=useState(Boolean(initialFirst && !initialLast));
  const [confirmed,setConfirmed]=useState(false);
  const preview=formatProductionDisplayName(first,oneName ? "" : last);
  return <fieldset className="stacked-form">
    <legend>{staffEntry ? "Participant’s production name" : "Name your production team sees"}</legend>
    <div className="form-row">
      <label className="field"><span>{staffEntry ? "First name they go by" : "First name you go by"}</span><input name="displayFirstName" required maxLength={80}
        value={first} onChange={event=>{setFirst(event.target.value);setConfirmed(false);}}/></label>
      {!oneName && <label className="field"><span>{staffEntry ? "Last name they go by" : "Last name you go by"}</span><input name="displayLastName" required maxLength={80}
        value={last} onChange={event=>{setLast(event.target.value);setConfirmed(false);}}/></label>}
    </div>
    <label className="checkline"><input name="useOneName" type="checkbox" checked={oneName}
      onChange={event=>{setOneName(event.target.checked);setConfirmed(false);}}/>{staffEntry ? "They go by one name." : "I go by one name."}</label>
    <p aria-live="polite">{preview ? <>Your face sheet and rosters will show <strong>{preview}</strong>.</> : "Enter the name to display on the face sheet and rosters."}</p>
    <label className="checkline"><input name="confirmDisplayName" type="checkbox" required checked={confirmed}
      onChange={event=>setConfirmed(event.target.checked)}/>{staffEntry ? "I verified this is the name they use." : "Show this name on the face sheet and rosters."}</label>
  </fieldset>;
}
