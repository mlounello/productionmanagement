import "server-only";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { projectOperationsEnabled } from "@/lib/project-lifecycle";

export async function loadProjectLifecycle(projectId: string) {
  const { data, error } = await createSupabaseAdminClient().from("projects")
    .select("status,operations_suspended,closed_at").eq("id", projectId).maybeSingle();
  if (error) throw new Error("Production status could not be verified.");
  return data;
}

export async function acceptsProjectOperations(projectId: string) {
  return projectOperationsEnabled(await loadProjectLifecycle(projectId));
}
