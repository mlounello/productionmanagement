"use server";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { allowProductionMagicLinkRequest } from "@/lib/branded-magic-link";
import { DISABLE_OUTBOUND_EMAIL } from "@/lib/config";
import { sendHtmlEmail } from "@/lib/outbound-email";
import { productionBookAudiencePath, type BookAddress } from "@/lib/production-book-address";
import { bookAudienceAllowsPerson, createIndividualBookUrl, loadBookAudienceAddress } from "@/lib/production-book-audience-entry";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const expiration = () => new Date(Date.now()+7*24*60*60*1000).toISOString();

export async function openMyProductionBook(address: BookAddress) {
  const path = productionBookAudiencePath(address);
  if (!path) notFound();
  const [user,target] = await Promise.all([getCurrentUser(),loadBookAudienceAddress(address)]);
  if (!target) notFound();
  if (!user) redirect(path);
  const admin = createSupabaseAdminClient();
  const {data:person} = await admin.from("people").select("id").eq("auth_user_id",user.id).maybeSingle();
  if (!person || !await bookAudienceAllowsPerson(target,person.id)) redirect(`${path}?access=review`);
  const url = await createIndividualBookUrl({
    projectId:target.project.id,personId:person.id,label:`Opened from ${target.audience.slug} Book address`,
    actorUserId:user.id,expiresAt:expiration(),
  });
  redirect(url);
}

export async function emailMyProductionBook(address: BookAddress, data: FormData) {
  const path = productionBookAudiencePath(address);
  if (!path) notFound();
  const email = z.string().trim().toLowerCase().email().max(254).safeParse(data.get("email"));
  if (!email.success) redirect(`${path}?access=email`);
  const clientAddress = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!DISABLE_OUTBOUND_EMAIL && allowProductionMagicLinkRequest(email.data,clientAddress)) {
    try {
      const target = await loadBookAudienceAddress(address);
      const admin = createSupabaseAdminClient();
      const {data:person} = target ? await admin.from("people").select("id,email")
        .ilike("email",email.data.replace(/[\\%_]/g,"\\$&")).maybeSingle() : {data:null};
      if (target && person?.email?.trim().toLowerCase()===email.data && await bookAudienceAllowsPerson(target,person.id)) {
        const bucket = Math.floor(Date.now()/(15*60_000));
        const idempotencyKey = `pm-book-entry-${target.project.id}-${person.id}-${bucket}`;
        const {data:recent,error} = await admin.from("outbound_email_jobs").select("id")
          .eq("idempotency_key",idempotencyKey).maybeSingle();
        if (!error && !recent) {
          const url = await createIndividualBookUrl({
            projectId:target.project.id,personId:person.id,label:`Requested from ${target.audience.slug} Book address`,
            expiresAt:expiration(),
          });
          await sendHtmlEmail({
            to:email.data,
            subject:`Your private Production Book link · ${target.project.title}`,
            html:`<p>Use this link to open your individual Production Book.</p>
              <p><a href="${url}">Open Your Production Book</a></p>
              <p>Keep this link private. It expires in seven days.</p>`,
          },{projectId:target.project.id,idempotencyKey});
        }
      }
    } catch {
      // The response is identical for a mismatch and a delivery failure.
    }
  }
  redirect(`${path}?access=requested`);
}
