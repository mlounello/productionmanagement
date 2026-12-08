import Link from "next/link";

const workspaceGroups = [
  { label: "Project", items: [
    ["overview", "Overview"], ["roles", "Roles & Assignments"], ["people", "People"],
    ["setup", "Setup"], ["dashboards", "Dashboards"]
  ] },
  { label: "Production", items: [
    ["auditions", "Auditions"], ["casting", "Casting & Offers"], ["onboarding", "Onboarding"],
    ["conflicts", "Schedule & Conflicts"], ["availability", "Company Availability"],
    ["production-book", "Production Book"]
  ] },
  { label: "Outreach & connections", items: [
    ["publicity", "Publicity"], ["communications", "Communications"],
    ["google-groups", "Google Groups"], ["integrations", "Integrations"]
  ] }
] as const;

export function ProjectWorkspaceNav({ projectId, active }: { projectId: string; active: string }) {
  return <nav className="project-workspace-tabs" aria-label="Project workspace">
    {workspaceGroups.map(({ label, items }) => <div key={label} className="project-workspace-nav-group">
      <span>{label}</span>
      <ul aria-label={label}>{items.map(([key, title]) => <li key={key}>
        <Link aria-current={active === key ? "page" : undefined} className={active === key ? "active" : ""}
          href={`/projects/${projectId}/${key}`}>{title}</Link>
      </li>)}</ul>
    </div>)}
  </nav>;
}
