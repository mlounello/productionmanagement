export function directorWorkspacePath(projectId: string, round: "auditions" | "callbacks" = "auditions", slotId?: string) {
  const query = new URLSearchParams({ step: round });
  if (slotId) query.set("slot", slotId);
  return `/projects/${encodeURIComponent(projectId)}/auditions/control?${query}`;
}
