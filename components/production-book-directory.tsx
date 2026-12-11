"use client";

import Image from "next/image";
import { useState } from "react";
import { bookGroupName, type FaceSheetEntry } from "@/lib/production-book-visibility";

export function ProductionBookDirectory({ entries }: { entries: FaceSheetEntry[] }) {
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const groups = [...new Set(entries.map(person => person.group))].sort((a,b) => bookGroupName(a).localeCompare(bookGroupName(b)));
  const needle = search.trim().toLowerCase();
  const matches = entries.filter(person => (!group || person.group === group) &&
    [person.name, ...person.roles].join(" ").toLowerCase().includes(needle));

  return <>
    <div className="form-row book-directory-controls">
      <label className="field"><span>Find a person or role</span><input value={search} onChange={event => setSearch(event.target.value)} type="search"/></label>
      {groups.length > 1 && <label className="field"><span>Production group</span><select value={group} onChange={event => setGroup(event.target.value)}>
        <option value="">All groups</option>
        {groups.map(value => <option key={value} value={value}>{bookGroupName(value)}</option>)}
      </select></label>}
    </div>
    {groups.map(value => {
      const people = matches.filter(person => person.group === value).sort((a,b) => a.name.localeCompare(b.name));
      if (!people.length) return null;
      return <section className="book-face-group" key={value}>
        <h3>{bookGroupName(value)}</h3>
        <div className="book-face-scroll">
          <table className="book-face-table" aria-label={`${bookGroupName(value)} face sheet`}>
            <thead><tr><th scope="col">Headshot</th><th scope="col">Production name</th><th scope="col">Role</th><th scope="col">Email</th></tr></thead>
            <tbody>{people.map(person => <tr key={person.id}>
              <td>{person.headshot ? <Image unoptimized src={person.headshot} alt="" width={64} height={64}/>
                : <span className="book-face-placeholder" aria-label="No headshot">{person.name.slice(0,1)}</span>}</td>
              <th scope="row">{person.name}</th>
              <td>{person.roles.join(" · ")}</td>
              <td>{person.email ? <a href={`mailto:${person.email}`}>{person.email}</a> : <span className="muted">—</span>}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>;
    })}
    {!matches.length && <p className="muted">No accepted participants match your search.</p>}
  </>;
}
