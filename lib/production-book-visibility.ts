// @ts-expect-error The Node test runner requires the TypeScript extension.
import { bookSections } from "./production-operations.ts";

type Audience = {
  id: string;
  slug: string;
  name: string;
  active: boolean;
  role_groups: string[];
  departments: string[];
  sections: string[];
};

export const bookSectionLabels: Record<(typeof bookSections)[number], string> = {
  overview: "About the production",
  directory: "Company face sheet",
  resources: "Resources",
  schedule: "Schedule and My Calls",
  announcements: "Updates",
  "call-sheets": "Call Sheets",
};

export function resolveBookVisibility(input: {
  audiences: Audience[];
  modules?: readonly string[] | null;
  roleGroups?: Set<string>;
  departments?: Set<string>;
  explicitIds?: Set<string>;
  audienceId?: string | null;
  includeGeneral: boolean;
}) {
  const { audiences, roleGroups, departments, explicitIds, audienceId, includeGeneral } = input;
  const sources = audiences.filter(audience => audience.active && (
    (includeGeneral && audience.slug === "general") || audience.id === audienceId ||
    explicitIds?.has(audience.id) || audience.role_groups.some(group => roleGroups?.has(group)) ||
    audience.departments.some(department => departments?.has(department))
  ));
  const audienceIds = new Set(sources.map(audience => audience.id));
  const grantedSections = new Set(sources.flatMap(audience => audience.sections ?? bookSections));
  const sections = new Set<string>(bookSections.filter(section =>
    grantedSections.has(section) && (input.modules ?? bookSections).includes(section)
  ));
  const visibleTo = (ids: readonly string[] | null | undefined) => !ids?.length || ids.some(id => audienceIds.has(id));
  return { sources, audienceIds, sections, visibleTo };
}

export function visibleBookResource(
  resource: { staff_only?: boolean; audience_ids: string[]; person_ids: string[]; department: string },
  scope: { visibleTo: (ids: string[]) => boolean; personId?: string | null; departments: Set<string> },
) {
  return !resource.staff_only && scope.visibleTo(resource.audience_ids) &&
    (!resource.person_ids.length || Boolean(scope.personId && resource.person_ids.includes(scope.personId))) &&
    (!resource.department || scope.departments.has(resource.department));
}

export function bookGroupName(group: string) {
  return group.replace(/[_-]+/g, " ").replace(/\b\w/g, char => char.toUpperCase());
}

export type FaceSheetEntry = {
  id: string;
  group: string;
  name: string;
  roles: string[];
  headshot?: string;
  email?: string;
};

export function isStaffBookMaterial(name: string, category: string) {
  return /meeting[\s_/-]+minutes|rehearsal[\s_/-]+reports?/i.test(`${name} ${category}`);
}

// Resources, announcements and call sheets are shown only to people they were assigned to:
// at least one audience, or a specific person or department. An empty assignment shows to nobody.
export function hasBookAssignment(item: { audience_ids?: readonly string[] | null; person_ids?: readonly string[] | null; department?: string | null }) {
  return Boolean(item.audience_ids?.length || item.person_ids?.length || item.department);
}
