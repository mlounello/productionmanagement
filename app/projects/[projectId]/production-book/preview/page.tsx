import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { loadProductionBookPreview } from "@/lib/production-book-access";
import { productionRosterName } from "@/lib/production-display-name";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { ParticipantBookView } from "@/app/production-book/[token]/book-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Preview Production Book", robots: { index: false, follow: false }, referrer: "no-referrer" };

const uuid = z.string().uuid();

/** "general", "audience:<id>" or "person:<id>"; anything else is treated as General. */
function parseViewer(value: string | undefined) {
  const [kind, id] = (value ?? "general").split(":");
  if ((kind === "audience" || kind === "person") && uuid.safeParse(id).success) return { kind, id } as const;
  return { kind: "general", id: null } as const;
}

export default async function ProductionBookPreview({ params, searchParams }: {
  params: Promise<{ projectId: string }>; searchParams: Promise<{ as?: string; view?: string }>;
}) {
  const [{ projectId: rawProjectId }, query] = await Promise.all([params, searchParams]);
  const projectId = uuid.safeParse(rawProjectId);
  if (!projectId.success) notFound();
  await requireUser();
  const supabase = await createSupabaseServerClient();
  const { data: canManage } = await supabase.rpc("has_production_book_permission", { target_project_id: projectId.data, requested: "manage_book" });
  // Same response for "no permission" and "no such project" so the page does not confirm that a production exists.
  if (!canManage) notFound();

  const viewer = parseViewer(query.as);
  const [{ data: project }, { data: audiences }, { data: assignments }] = await Promise.all([
    supabase.from("projects").select("id,title,production_book_enabled").eq("id", projectId.data).maybeSingle(),
    supabase.from("production_book_audiences").select("id,name,slug").eq("project_id", projectId.data).eq("active", true).order("sort_order"),
    supabase.from("role_assignments").select("person_id,people(display_name,email)").eq("project_id", projectId.data).eq("status", "accepted"),
  ]);
  if (!project) notFound();

  const people = [...new Map((assignments ?? []).map(row => {
    const person = row.people as unknown as { display_name: string; email: string | null } | null;
    // Managers already see this email on the Face Sheet; it only tells apart people whose names are pending.
    const label = productionRosterName(person, row.person_id);
    return [row.person_id, person?.email ? `${label} (${person.email})` : label] as const;
  })).entries()].sort((a, b) => a[1].localeCompare(b[1]));

  const data = project.production_book_enabled ? await loadProductionBookPreview({
    project_id: projectId.data,
    scope_type: viewer.kind === "person" ? "person" : viewer.kind === "audience" ? "audience" : "general",
    audience_id: viewer.kind === "audience" ? viewer.id : null,
    person_id: viewer.kind === "person" ? viewer.id : null,
  }) : null;

  // "General" is the first option already ("Anyone with the General link").
  const groupAudiences = (audiences ?? []).filter(audience => audience.slug !== "general");
  const asValue = viewer.id ? `${viewer.kind}:${viewer.id}` : "general";
  const href = (page: string) => {
    const search = new URLSearchParams({ as: asValue });
    if (page !== "home") search.set("view", page);
    return `/projects/${projectId.data}/production-book/preview?${search}`;
  };
  const viewerName = viewer.kind === "person" ? people.find(([id]) => id === viewer.id)?.[1]
    : viewer.kind === "audience" ? audiences?.find(audience => audience.id === viewer.id)?.name : "General Production";

  return <>
    <section className="book-preview-banner" role="region" aria-label="Preview controls">
      <div>
        <strong>Preview — read only</strong>
        <p>You are seeing the Book as <em>{viewerName ?? "this selection"}</em> would. Nothing you do here is saved or sent, and no one is notified.</p>
      </div>
      <form method="get" className="book-preview-switcher">
        <label className="field"><span>View as</span>
          <select name="as" defaultValue={asValue}>
            <option value="general">Anyone with the General link</option>
            {groupAudiences.length > 0 && <optgroup label="A whole group">
              {groupAudiences.map(audience => <option key={audience.id} value={`audience:${audience.id}`}>{audience.name}</option>)}
            </optgroup>}
            {people.length > 0 && <optgroup label="One person (all their roles)">
              {people.map(([id, name]) => <option key={id} value={`person:${id}`}>{name}</option>)}
            </optgroup>}
          </select></label>
        <button className="secondary">Switch view</button>
        <Link className="button" href={`/projects/${projectId.data}/production-book/manage/access`}>Exit preview</Link>
      </form>
    </section>
    {data ? <ParticipantBookView view={query.view ?? "home"} preview={{ data, href }} />
      : <div className="page"><section className="panel">
        <h2>Nothing to preview for this selection</h2>
        <p>{project.production_book_enabled
          ? "This person has no accepted role yet, or this group is switched off. Choose another view above."
          : "This production’s Book is not active yet."}</p>
      </section></div>}
  </>;
}
