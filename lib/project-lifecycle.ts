export const operationalProjectStatuses = ["planning", "active", "paused"] as const;

export type ProjectLifecycle = { status: string; operations_suspended?: boolean | null; closed_at?: string | null };

export function isArchivedProduction(project: ProjectLifecycle) {
  return project.status === "archived" || project.status === "completed";
}

export function projectOperationsEnabled(project: ProjectLifecycle | null | undefined) {
  return Boolean(project && !isArchivedProduction(project) && !project.operations_suspended);
}

export function projectEmailCanSend(project: ProjectLifecycle | null | undefined, createdAt: string) {
  return projectOperationsEnabled(project) && (!project?.closed_at || Date.parse(createdAt) > Date.parse(project.closed_at));
}

export const productionNotTakingResponses = "This production is closed or is not accepting responses right now.";
