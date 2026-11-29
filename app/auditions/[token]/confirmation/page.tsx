import Link from "next/link";
import { notFound } from "next/navigation";
import { manageAuditionBookingAction } from "@/app/auditions/[token]/actions";
import { getApplicantAudition } from "@/lib/applicant-audition";
import { auditionMaterialsUrl, formatAuditionBookingTime, type AuditionBooking } from "@/lib/audition-confirmation-model";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function AuditionConfirmationPage({ params, searchParams }: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ access?: string; error?: string; success?: string; warning?: string }>;
}) {
  const { token } = await params;
  const query = await searchParams;
  if (!query.access) notFound();
  const registration = await getApplicantAudition(token, query.access);
  if (!registration) notFound();
  const admin = createSupabaseAdminClient();
  const [{ data: bookingData, error: bookingError }, { data: materials }] = await Promise.all([
    admin.rpc("get_public_audition_booking_summary", { access_token: query.access }),
    admin.from("project_google_calendar_settings").select("audition_materials_enabled,audition_materials_url").eq("project_id", registration.project_id).maybeSingle(),
  ]);
  const bookings = (bookingData ?? []) as AuditionBooking[];
  const practiceLink = materials?.audition_materials_enabled ? auditionMaterialsUrl(materials.audition_materials_url) : "";
  const canEdit = registration.open && registration.active;
  const cancelled = registration.status === "cancelled" || Boolean(registration.cancelled_at);
  return <div className="page public-form-page"><section className="panel stacked-form">
    <div><p className="eyebrow">{registration.form.title}</p><h1>{cancelled ? "Audition registration cancelled" : "Your audition registration"}</h1>
      <p>{cancelled ? "This registration is no longer active." : "Your audition form was submitted. Keep this private link for your records."}</p>
    </div>
    {query.error ? <p className="setup-warning" role="alert">{query.error}</p> : null}
    {query.success ? <p className="success-message" role="status">{query.success}</p> : null}
    {query.warning ? <p className="setup-warning" role="alert">{query.warning}</p> : null}
    {bookingError ? <p className="setup-warning">We couldn’t load your booked times. Please try again or contact production staff.</p> : null}
    {!cancelled && bookings.length ? <section><h2>Your audition schedule</h2><div className="compact-list">
      {bookings.map((booking) => <div className="table-row" key={booking.field_key}><div>
        <strong>{booking.title || "Audition"}{booking.auto_assigned ? " · Automatically assigned" : ""}</strong>
        <span>{formatAuditionBookingTime(booking)}{booking.location ? ` · ${booking.location}` : ""}</span>
      </div></div>)}
    </div></section> : null}
    {!cancelled && practiceLink ? <p><a href={practiceLink} target="_blank" rel="noopener noreferrer">Open the audition sides and practice materials</a></p> : null}
    {canEdit ? <section>
      <h2>Make a change</h2>
      <p>{registration.form.allow_reschedule ? "Edit your answers or choose a different available time before registration closes. Any separate rescheduling deadline still applies." : "Edit your answers before registration closes. Contact production staff if you need to change a booking."}</p>
      <div className="form-actions">
        <Link className="button" prefetch={false} href={`/auditions/${token}?${new URLSearchParams({ edit: query.access })}`}>Edit audition {registration.form.allow_reschedule ? "or change booking" : "form"}</Link>
        {registration.form.allow_cancel ? <form action={manageAuditionBookingAction}>
          <input type="hidden" name="formToken" value={token} />
          <input type="hidden" name="accessToken" value={query.access} />
          <input type="hidden" name="requestedAction" value="cancel" />
          <ConfirmSubmitButton className="button danger" message="Cancel your audition registration and release the booked times?">Cancel audition registration</ConfirmSubmitButton>
        </form> : null}
      </div>
    </section> : !cancelled ? <p className="muted">This registration is now read-only. Contact production staff if you need help.</p> : null}
  </section></div>;
}
