"use server";

import { cookies } from "next/headers";
import { DEVICE_COOKIE_PREFIX } from "@/lib/production-book-device";

import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { hashProductionBookToken } from "@/lib/production-book";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function acknowledgeFromMyBookAction(formData:FormData) {
  const input = z.object({
    token:z.string().regex(/^[A-Za-z0-9_-]{40,100}$/),requestId:z.string().uuid(),
  }).safeParse({token:formData.get("token"),requestId:formData.get("requestId")});
  if (!input.success) notFound();
  const {token,requestId} = input.data;
  const {data,error} = await createSupabaseAdminClient().rpc("acknowledge_book_item_from_link",{
    credential_hash:hashProductionBookToken(token),target_request:requestId,
  });
  redirect(`/production-book/${token}/updates?ack=${!error && data ? "recorded" : "unavailable"}`);
}

export async function forgetThisDeviceAction() {
  const store = await cookies();
  for (const cookie of store.getAll()) if (cookie.name.startsWith(DEVICE_COOKIE_PREFIX)) store.delete(cookie.name);
}
