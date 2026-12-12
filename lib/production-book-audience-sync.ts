// Kept dependency-free so it can be unit tested. Matches bookGroupName() in production-book-visibility.
const groupLabel = (group: string) => group.replace(/[_-]+/g, " ").replace(/\b\w/g, char => char.toUpperCase());

/** Sections a newly created group audience grants. The face sheet and call sheets stay opt-in. */
export const newGroupAudienceSections = ["overview", "schedule", "announcements", "resources"] as const;

type AudienceRow = { slug: string; role_groups: string[] };

/**
 * Production groups that have roles in this show but are not named by any audience, active or not.
 * An audience a manager switched off is respected rather than quietly re-created.
 */
export function missingGroupAudiences(roleGroupsInUse: Iterable<string | null | undefined>, audiences: AudienceRow[]) {
  const covered = new Set(audiences.flatMap(audience => audience.role_groups));
  const usedSlugs = new Set(audiences.map(audience => audience.slug));
  const rows: { name: string; slug: string; role_groups: string[]; sections: string[] }[] = [];
  for (const group of [...new Set([...roleGroupsInUse].filter((value): value is string => Boolean(value)))].sort()) {
    if (covered.has(group) || !/^[a-z0-9_]+$/.test(group)) continue;
    const base = group.replace(/_+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
    if (!base) continue;
    let slug = base;
    for (let suffix = 2; usedSlugs.has(slug); suffix += 1) slug = `${base}-${suffix}`;
    usedSlugs.add(slug);
    rows.push({ name: groupLabel(group), slug, role_groups: [group], sections: [...newGroupAudienceSections] });
  }
  return rows;
}
