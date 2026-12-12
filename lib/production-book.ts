import { createHash, randomBytes } from "node:crypto";

export type BookScope = {
  projectId: string;
  accessLinkId: string;
  scopeType: "general" | "audience" | "person" | "calendar";
  audienceId: string | null;
  personId: string | null;
};

export function createProductionBookToken() {
  return randomBytes(32).toString("base64url");
}

export function hashProductionBookToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isUsableAccessLink(link: { revoked_at: string | null; expires_at: string | null }, now = new Date()) {
  return !link.revoked_at && (!link.expires_at || new Date(link.expires_at).getTime() > now.getTime());
}

export function escapeIcs(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

export function icsTimestamp(value: string) {
  return new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function productionBookEventUid(projectId: string, eventId: string) {
  return `${eventId}.${projectId}@prodmind`;
}

export function buildProductionBookIcs(input: {
  projectId: string;
  title: string;
  events: Array<{ id: string; title: string; starts_at: string; ends_at: string | null; location: string; description: string; status: string; updated_at?: string; revision?: number; all_day_start?: string; all_day_end?: string }>;
}) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ProdMind//Production Book//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcs(input.title)}`,
  ];
  for (const event of input.events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${productionBookEventUid(input.projectId, event.id)}`,
      `DTSTAMP:${icsTimestamp(event.updated_at ?? event.starts_at)}`,
      `SEQUENCE:${event.revision ?? 0}`,
      event.all_day_start && event.all_day_end ? `DTSTART;VALUE=DATE:${event.all_day_start.replaceAll("-", "")}` : `DTSTART:${icsTimestamp(event.starts_at)}`,
      event.all_day_start && event.all_day_end ? `DTEND;VALUE=DATE:${event.all_day_end.replaceAll("-", "")}` : `DTEND:${icsTimestamp(event.ends_at ?? event.starts_at)}`,
      `SUMMARY:${escapeIcs(event.title)}`,
      `LOCATION:${escapeIcs(event.location ?? "")}`,
      `DESCRIPTION:${escapeIcs(event.description ?? "")}`,
      `STATUS:${event.status === "cancelled" ? "CANCELLED" : "CONFIRMED"}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}

export function callTargetsPerson(call: { target_type: string; target_id: string | null; target_key: string }, input: {
  personId: string;
  roleIds: Set<string>;
  roleGroups: Set<string>;
  departments: Set<string>;
  audienceIds: Set<string>;
}) {
  if (call.target_type === "production") return true;
  if (call.target_type === "person") return call.target_id === input.personId;
  if (call.target_type === "role") return Boolean(call.target_id && input.roleIds.has(call.target_id));
  if (call.target_type === "audience") return Boolean(call.target_id && input.audienceIds.has(call.target_id));
  if (call.target_type === "role_group") return input.roleGroups.has(call.target_key);
  if (call.target_type === "department") return input.departments.has(call.target_key);
  return false;
}
