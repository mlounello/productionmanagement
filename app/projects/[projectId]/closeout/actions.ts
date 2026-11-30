"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export async function setProductionCloseoutAction(formData: FormData) {
  await requireUser();
  const projectId = z.string().uuid().parse(formData.get("projectId"));
  const base = `/projects/${projectId}`;
  const parsed = z.object({
    operation: z.enum(["close", "reopen", "resume"]),
    note: z.string().trim().max(2000),
    confirmed: z.literal("on"),
  }).safeParse({ operation: formData.get("operation"), note: formData.get("note") ?? "", confirmed: formData.get("confirmed") });
  const failure = (message: string) => `${base}/closeout?step=confirm${formData.get("operation") === "close" ? "&closeAgain=1" : ""}&error=${encodeURIComponent(message)}`;
  if (!parsed.success) redirect(failure("Confirm the change and make sure your note is no longer than 2,000 characters."));
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("set_production_closeout", {
    target_project: projectId, operation: parsed.data.operation, closeout_note: parsed.data.note,
  });
  if (error) redirect(failure(error.message));
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath(base, "layout");
  const message = parsed.data.operation === "close" ? "Production closed and moved to the archive." :
    parsed.data.operation === "reopen" ? "Production reopened. Automations and participant responses are still paused." :
      "Production operations resumed. Email queued before closeout will not be sent.";
  redirect(`${base}/overview?success=${encodeURIComponent(message)}`);
}
