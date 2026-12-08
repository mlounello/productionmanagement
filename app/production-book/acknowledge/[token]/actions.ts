"use server";
import { redirect } from "next/navigation";
import { notFound } from "next/navigation";
import { loadBookAcknowledgment } from "@/lib/production-book-acknowledgment";

export async function acknowledgeProductionItemAction(formData:FormData){
  const token = String(formData.get("token") ?? "");
  const data = await loadBookAcknowledgment(token);
  if (!data) notFound();
  if (!data.request.acknowledged_at) {
    const { error } = await data.admin.from("production_acknowledgment_requests")
      .update({acknowledged_at:new Date().toISOString()}).eq("id",data.request.id).is("acknowledged_at",null);
    if (error) redirect(`/production-book/acknowledge/${token}?error=save`);
  }
  redirect(`/production-book/acknowledge/${token}`);
}
