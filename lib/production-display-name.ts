export function formatProductionDisplayName(first: string, last: string) {
  return [first.trim(),last.trim()].filter(Boolean).join(" ");
}

export function confirmedProductionName(person?: {display_name?: string | null} | null) {
  return person?.display_name?.trim() || "";
}

export function productionRosterName(person?: {display_name?: string | null} | null, personId?: string) {
  return confirmedProductionName(person) || (personId ? `Name pending · ${personId.slice(-6)}` : "Name pending");
}
