export type AuditionBooking = {
  field_key: string;
  auto_assigned: boolean;
  slot_id: string;
  starts_at: string;
  ends_at: string | null;
  title: string;
  location: string;
};

export function auditionMaterialsUrl(value: string) {
  const raw = value.trim();
  if (!raw || raw.length > 2048 || !raw.startsWith("https://")) return "";
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

export function formatAuditionBookingTime(booking: AuditionBooking) {
  const eastern = { timeZone: "America/New_York" };
  const day = new Intl.DateTimeFormat("en-US", { ...eastern, dateStyle: "full" });
  const time = new Intl.DateTimeFormat("en-US", { ...eastern, timeStyle: "short" });
  const start = new Date(booking.starts_at);
  const end = booking.ends_at ? new Date(booking.ends_at) : null;
  const date = day.format(start);
  const endLabel = end ? `–${day.format(end) === date ? "" : `${day.format(end)} at `}${time.format(end)}` : "";
  return `${date} · ${time.format(start)}${endLabel} Eastern time`;
}

export function auditionConfirmationPath(formToken: string, access: string) {
  return `/auditions/${formToken}/confirmation?${new URLSearchParams({ access })}`;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]!);

export type AuditionRescheduleBooking = AuditionBooking & { instructions?: string; session_id: string };

export function auditionRescheduledEmail(input: {
  to: string; applicantName: string; productionTitle: string;
  previous: AuditionRescheduleBooking[]; updated: AuditionRescheduleBooking[];
  manageUrl?: string; materialsUrl?: string;
}) {
  const title = input.productionTitle.replace(/[\r\n]+/g, " ").trim() || "Siena Theatre";
  const rows = (bookings: AuditionRescheduleBooking[], instructions: boolean) => bookings.map((booking) =>
    `<li><strong>${escapeHtml(booking.title)}</strong><br>${escapeHtml(formatAuditionBookingTime(booking))}${booking.location ? `<br>${escapeHtml(booking.location)}` : ""}${instructions && booking.instructions ? `<br>${escapeHtml(booking.instructions).replace(/\r?\n/g, "<br>")}` : ""}</li>`).join("");
  const materials = auditionMaterialsUrl(input.materialsUrl ?? "");
  return {
    to: input.to,
    subject: `Audition rescheduled: ${title}`,
    html: `<h2>Your audition time has changed</h2>
<p>Hi ${escapeHtml(input.applicantName || "there")},</p>
<p>Production Management updated your existing audition registration for <strong>${escapeHtml(title)}</strong>. You do not need to register again.</p>
<h3>Updated schedule</h3><ul>${rows(input.updated, true)}</ul>
<h3>Previous schedule</h3><ul>${rows(input.previous, false)}</ul>
${materials ? `<p><a href="${escapeHtml(materials)}">Open audition practice materials</a></p>` : ""}
${input.manageUrl ? `<p><a href="${escapeHtml(input.manageUrl)}">View your audition registration</a></p><p>This link is private. Please don’t forward it.</p>` : ""}`,
  };
}

export function auditionConfirmationEmail(input: {
  to: string;
  applicantName: string;
  productionTitle: string;
  bookings: AuditionBooking[];
  manageUrl: string;
  materialsUrl?: string;
}) {
  const title = input.productionTitle.replace(/[\r\n]+/g, " ").trim() || "Siena Theatre";
  const rows = input.bookings.map((booking) => `<li><strong>${escapeHtml(booking.title || "Audition")}</strong><br>${escapeHtml(formatAuditionBookingTime(booking))}${booking.location ? `<br>${escapeHtml(booking.location)}` : ""}</li>`).join("");
  const materials = auditionMaterialsUrl(input.materialsUrl ?? "");
  return {
    to: input.to,
    subject: `Audition confirmed: ${title}`,
    html: `<h2>Your audition is confirmed</h2>
<p>Hi ${escapeHtml(input.applicantName || "there")},</p>
<p>We received your audition form for <strong>${escapeHtml(title)}</strong>. Here’s your booked schedule:</p>
<ul>${rows}</ul>
${materials ? `<p><a href="${escapeHtml(materials)}">Open the audition sides and practice materials</a></p>` : ""}
<p><a href="${escapeHtml(input.manageUrl)}">View or manage your audition</a></p>
<p>Use your private link to review your booking, update eligible answers, or change your time when self-service rescheduling is available. Please don’t forward this link.</p>`,
  };
}
