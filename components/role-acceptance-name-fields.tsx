"use client";

import { useState } from "react";
import { ProductionDisplayNameFields } from "@/components/production-display-name-fields";

export function RoleAcceptanceNameFields({initialFirst,initialLast}: {initialFirst?:string;initialLast?:string}) {
  const [decision,setDecision]=useState("accept");
  return <>
    <label className="field"><span>Decision</span><select name="decision" required value={decision} onChange={event=>setDecision(event.target.value)}>
      <option value="accept">I accept this role and agree to the requirements above</option>
      <option value="decline">I decline this role</option>
    </select></label>
    {decision==="accept" && <ProductionDisplayNameFields initialFirst={initialFirst} initialLast={initialLast}/>}
    <label className="field"><span>{decision==="accept" ? "Legal name for this agreement" : "Name for this response"}</span><input name="typedName" required minLength={2} maxLength={180}/>
      {decision==="accept" && <small>Your typed signature is kept with the agreement.</small>}</label>
  </>;
}
