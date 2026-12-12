import { NextResponse } from "next/server";
import { z } from "zod";
import { DEVICE_MAX_AGE_SECONDS, createDeviceValue, deviceCookieName } from "@/lib/production-book-device";
import { loadProductionBookAccess } from "@/lib/production-book-access";
import { profileIntakeHmacSecret } from "@/lib/profile-intake-secret";

export const dynamic = "force-dynamic";

// Called by a personal Book page after it opens. Only a valid personal link can set the cookie.
export async function POST(request: Request) {
  const body = z.object({ token: z.string().min(40).max(100) }).safeParse(await request.json().catch(() => null));
  if (!body.success) return new NextResponse(null, { status: 400 });
  let secret: string;
  try { secret = profileIntakeHmacSecret(process.env); } catch { return new NextResponse(null, { status: 204 }); }
  const data = await loadProductionBookAccess(body.data.token);
  if (!data || data.link.scope_type !== "person" || !data.link.person_id) return new NextResponse(null, { status: 204 });
  const response = new NextResponse(null, { status: 204 });
  response.cookies.set(deviceCookieName(data.link.project_id), createDeviceValue(data.link.project_id, data.link.person_id, secret), {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: DEVICE_MAX_AGE_SECONDS,
  });
  return response;
}
