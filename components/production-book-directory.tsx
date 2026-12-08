"use client";

import Image from "next/image";
import { useState } from "react";

export type BookDirectoryEntry = {
  id: string; name: string; pronouns: string; roles: string[]; departments: string[];
  email?: string; phone?: string; headshot?: string;
};

export function ProductionBookDirectory({ entries }: { entries: BookDirectoryEntry[] }) {
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [mode, setMode] = useState<"faces" | "contacts">("faces");
  const departments = [...new Set(entries.flatMap(person=>person.departments))].sort();
  const needle = search.trim().toLowerCase();
  const matches = entries.filter(person=>(!department || person.departments.includes(department)) &&
    (!needle || [person.name, ...person.roles, ...person.departments].join(" ").toLowerCase().includes(needle)));
  return <>
    <div className="form-row book-directory-controls">
      <label className="field"><span>Find company members</span><input value={search} onChange={event=>setSearch(event.target.value)} type="search"/></label>
      <label className="field"><span>Department</span><select value={department} onChange={event=>setDepartment(event.target.value)}>
        <option value="">All departments</option>{departments.map(value=><option key={value}>{value}</option>)}
      </select></label>
      <label className="field"><span>View</span><select value={mode} onChange={event=>setMode(event.target.value === "contacts" ? "contacts" : "faces")}>
        <option value="faces">Face sheet</option><option value="contacts">Contact sheet</option>
      </select></label>
    </div>
    {matches.length ? <div className={mode === "faces" ? "face-sheet" : "stacked-form"}>
      {matches.map(person=><article key={person.id} className={mode === "contacts" ? "assignment-card" : undefined}>
        {mode === "faces" && (person.headshot
          ? <Image unoptimized src={person.headshot} alt="" width={180} height={180}/>
          : <div className="face-placeholder" aria-hidden="true">{person.name.slice(0,1)}</div>)}
        <h3>{person.name}</h3>
        {person.pronouns && <p>{person.pronouns}</p>}
        <p>{person.roles.join(" · ")}{person.departments.length ? ` · ${person.departments.join(", ")}` : ""}</p>
        {(person.email || person.phone) && <address>
          {person.email && <a href={`mailto:${person.email}`}>{person.email}</a>}
          {person.phone && <a href={`tel:${person.phone}`}>{person.phone}</a>}
        </address>}
      </article>)}
    </div> : <p className="muted">No company members match those filters.</p>}
  </>;
}
