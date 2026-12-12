// Summarizes a day of the production schedule from submitted availability.
// Colors follow the owner's scheme: green = everyone who answered is free,
// gold = someone has a conflict, red = nobody who answered is free.

export type DayTone = "green" | "gold" | "red" | "none";
export type DayPerson = { status: "fully_available" | "partially_available" | "unavailable" | "missing" };
export type DaySummary = { tone: DayTone; label: string; conflicts: number; unavailable: number; missing: number; responded: number };

export const dayToneColors: Record<DayTone, { color: string; text: string }> = {
  green: { color: "#006b54", text: "#ffffff" },
  gold: { color: "#fcc917", text: "#1f2937" },
  red: { color: "#b01c2e", text: "#ffffff" },
  none: { color: "#6b7280", text: "#ffffff" },
};

export function summarizeDay(people: DayPerson[]): DaySummary {
  const responded = people.filter(person => person.status !== "missing");
  const missing = people.length - responded.length;
  const unavailable = responded.filter(person => person.status === "unavailable").length;
  const partial = responded.filter(person => person.status === "partially_available").length;
  const conflicts = unavailable + partial;
  const waiting = missing ? ` (${missing} not answered yet)` : "";
  if (!responded.length) return { tone: "none", label: "No availability answers yet", conflicts: 0, unavailable: 0, missing, responded: 0 };
  if (unavailable === responded.length) return { tone: "red", label: `Nobody available${waiting}`, conflicts, unavailable, missing, responded: responded.length };
  if (conflicts) return { tone: "gold", label: `${conflicts} with ${conflicts === 1 ? "a conflict" : "conflicts"}${waiting}`, conflicts, unavailable, missing, responded: responded.length };
  return { tone: "green", label: `Everyone who answered is available${waiting}`, conflicts: 0, unavailable: 0, missing, responded: responded.length };
}
