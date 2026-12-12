import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { deviceCookieName, readDeviceValue } from "@/lib/production-book-device";
import { profileIntakeHmacSecret } from "@/lib/profile-intake-secret";
import { productionBookAudiencePath } from "@/lib/production-book-address";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { bookAudienceAllowsPerson, createIndividualBookUrl, loadBookAudienceAddress } from "@/lib/production-book-audience-entry";

export const dynamic = "force-dynamic";

// A remembered device skips the email step. The roster is re-checked every time, so someone who was
// removed from this group (or whose access was changed) is sent back to the normal sign-in.
export async function GET(request: NextRequest, { params }: { params: Promise<{ year: string; show: string; group: string }> }) {
  const address = await params;
  const path = productionBookAudiencePath(address);
  if (!path) return new NextResponse(null, { status: 404 });
  const back = new URL(`${path}?access=email`, request.url);
  let secret: string;
  try { secret = profileIntakeHmacSecret(process.env); } catch { return NextResponse.redirect(back); }
  const target = await loadBookAudienceAddress(address);
  if (!target) return new NextResponse(null, { status: 404 });
  const remembered = readDeviceValue((await cookies()).get(deviceCookieName(target.project.id))?.value, target.project.id, secret);
  if (!remembered) return NextResponse.redirect(back);
  // A manager who revokes this person's links after the device was remembered ends the shortcut too.
  const { data: revoked } = await createSupabaseAdminClient().from("production_book_access_links").select("id")
    .eq("project_id", target.project.id).eq("person_id", remembered.personId).not("revoked_at", "is", null)
    .gt("revoked_at", new Date(remembered.issuedAt).toISOString()).limit(1);
  if (revoked?.length) {
    const response = NextResponse.redirect(back);
    response.cookies.delete(deviceCookieName(target.project.id));
    return response;
  }
  // Remembered, but not part of this particular group: say so plainly and keep the device remembered.
  if (!(await bookAudienceAllowsPerson(target, remembered.personId))) return NextResponse.redirect(new URL(`${path}?access=device`, request.url));
  const url = await createIndividualBookUrl({
    projectId: target.project.id, personId: remembered.personId, label: `Opened from remembered device (${target.audience.slug})`,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  });
  return NextResponse.redirect(new URL(new URL(url).pathname, request.url));
}
