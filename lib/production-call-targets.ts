// Plain-language "who is called" choices for a call, and a live conflict check
// for them. A target is encoded as "production", "role_group:cast",
// "department:Lighting", "audience:<id>", "role:<id>" or "person:<id>".

export type CallTarget = { type: "production" | "role_group" | "department" | "audience" | "role" | "person"; key: string; id: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseCallTarget(value: string): CallTarget | null {
  if (value === "production") return { type: "production", key: "", id: null };
  const split = value.indexOf(":");
  if (split < 1) return null;
  const type = value.slice(0, split), rest = value.slice(split + 1).trim();
  if (!rest || rest.length > 120) return null;
  if (type === "role_group" || type === "department") return { type, key: rest, id: null };
  if ((type === "audience" || type === "role" || type === "person") && UUID.test(rest)) return { type, key: "", id: rest };
  return null;
}

export function parseCallTargets(values: string[]): CallTarget[] {
  const seen = new Set<string>();
  const out: CallTarget[] = [];
  for (const value of values) {
    const target = parseCallTarget(value);
    if (!target) continue;
    const key = `${target.type}|${target.key}|${target.id ?? ""}`;
    if (!seen.has(key)) { seen.add(key); out.push(target); }
  }
  // "Everyone" already covers everything else, so do not also add narrower calls.
  return out.some(target => target.type === "production") ? out.filter(target => target.type === "production") : out;
}

export type ConflictPerson = {
  id: string; name: string; status: "partially_available" | "unavailable"; detail: string;
  roleGroups: string[]; roleIds: string[]; departments: string[];
};

// People with a reported conflict who would be called by the chosen targets.
// `unchecked` lists targets we cannot resolve to people here (audiences), so the
// screen can say so honestly instead of staying silent.
export function conflictsForTargets(people: ConflictPerson[], values: string[]) {
  const targets = parseCallTargets(values);
  const unchecked = targets.filter(target => target.type === "audience");
  const affected = people.filter(person => targets.some(target => {
    if (target.type === "production") return true;
    if (target.type === "role_group") return person.roleGroups.includes(target.key);
    if (target.type === "department") return person.departments.includes(target.key);
    if (target.type === "role") return target.id !== null && person.roleIds.includes(target.id);
    if (target.type === "person") return person.id === target.id;
    return false;
  }));
  return { affected, unchecked };
}
