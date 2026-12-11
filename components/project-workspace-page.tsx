import { productionRosterName } from "@/lib/production-display-name";
import { easternDateTimeInput } from "@/lib/production-time";
import Link from "next/link";
import { CastingOverviewNotice } from "@/components/casting-overview-notice";
import nextDynamic from "next/dynamic";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import {
  addProjectLocationAction,
  archiveTimelineGroupAction,
  bulkAssignTheatreBudgetGuestArtistsAction,
  bulkCreateRoleAssignmentsAction,
  bulkCreateProjectRolesAction,
  copyProjectRolesAction,
  createAndLinkTheatreBudgetGuestArtistAction,
  createPersonAction,
  createProjectRoleAction,
  createRoleAssignmentAction,
  createTimelineGroupAction,
  deleteCalendarItemAction,
  deleteProjectAction,
  deleteRoleAssignmentAction,
  deleteRunOfShowItemAction,
  linkPlaybillShowAction,
  linkTheatreBudgetProjectAction,
  linkTheatreBudgetGuestArtistAction,
  offboardGuestArtistAction,
  removeProjectLocationAction,
  replaceRoleAssignmentPersonAction,
  saveTheatreBudgetDepartmentAccessAction,
  sendTheatreBudgetDepartmentAccessLinkAction,
  syncAllProjectIntegrationsAction,
  syncProjectRoleToPlaybillAction,
  syncRoleAssignmentToPlaybillAction,
  unlinkPlaybillShowAction,
  unlinkTheatreBudgetProjectAction,
  unlinkTheatreBudgetGuestArtistAction,
  updateProjectRoleAction,
  updateRoleAssignmentAction
} from "@/app/projects/[projectId]/actions";
import type { ProjectGanttSection } from "@/components/project-gantt";
import { PeopleDirectory, type DirectoryPerson } from "@/components/people-directory";
import { ProjectWorkspaceNav } from "@/components/project-workspace-nav";
import { WorkspaceHeading } from "@/components/ui/workspace-heading";
import { temporaryEmployeeOnboardingLabel } from "@/lib/assignment-lifecycle";
import { ProjectPosterUploader } from "@/components/project-poster-uploader";
import { ProjectReadinessChecklist } from "@/components/project-readiness-checklist";
import { ProjectSwitcher } from "@/components/project-switcher";
import { FeedbackBanner } from "@/components/ui/feedback-banner";
import { InlineHelp } from "@/components/ui/inline-help";
import { StatusBadge } from "@/components/ui/status-badge";
import { fetchPlaybillShowRoles, fetchPlaybillShows } from "@/lib/playbill";
import { fetchActiveDepartments, fetchActiveLocations, fetchActiveReferenceValues } from "@/lib/reference-data";
import { fetchTheatreBudgetContractSummaries, fetchTheatreBudgetGuestArtists, fetchTheatreBudgetProjectDepartments, fetchTheatreBudgetProjects, type TheatreBudgetGuestArtist } from "@/lib/theatre-budget";
import type { ProjectWorkspaceKey } from "@/lib/project-routes";
import { loadProjectReadiness } from "@/lib/project-readiness";
import { isArchivedProduction, projectOperationsEnabled } from "@/lib/project-lifecycle";
import { displayStatus } from "@/lib/status-display";
import { THEATRE_BUDGET_SITE_URL } from "@/lib/config";

const ProjectCalendar = nextDynamic(() => import("@/components/project-calendar").then((module) => module.ProjectCalendar));
const ProjectGantt = nextDynamic(() => import("@/components/project-gantt").then((module) => module.ProjectGantt));
const BulkRoleImport = nextDynamic(() => import("@/components/bulk-role-import").then((module) => module.BulkRoleImport));
const BulkAssignmentForms = nextDynamic(() => import("@/components/bulk-assignment-forms").then((module) => module.BulkAssignmentForms));
const AssignmentCreateForm = nextDynamic(() => import("@/components/assignment-create-form").then((module) => module.AssignmentCreateForm));

export const dynamic = "force-dynamic";

const DAY_MS = 24 * 60 * 60 * 1000;

type Project = {
  id: string;
  title: string;
  project_type: string;
  status: string;
  operations_suspended: boolean;
  starts_on: string | null;
  ends_on: string | null;
  poster_image_url: string;
};

type CalendarItem = {
  id: string;
  title: string;
  item_type: string;
  starts_at: string | null;
  ends_at: string | null;
  due_at: string | null;
  all_day: boolean;
  status: string;
  description: string;
  department: string;
  department_id: string | null;
  location: string;
  location_id: string | null;
  timeline_group_id: string | null;
  is_run_of_show_relevant: boolean;
  run_of_show_order: number | null;
  cue_number: string;
  duration_minutes: number | null;
  run_of_show_notes: string;
};

type TimelineGroup = {
  id: string;
  name: string;
  slug: string;
  description: string;
  color_key: string;
  sort_order: number;
  is_active: boolean;
};

type GanttSection = {
  group: TimelineGroup | null;
  items: CalendarItem[];
  range: { start: Date; end: Date } | null;
};

type ProjectRole = {
  id: string;
  name: string;
  public_description: string;
  role_group: string;
  department: string;
  playbill_sync_status: string;
  sync_notes: string;
  budget_access_expected: boolean;
  allows_multiple_assignments: boolean;
  assignment_capacity: number | null;
};

type Person = {
  id: string;
  full_name: string;
  display_name: string;
  first_name: string;
  middle_name: string;
  last_name: string;
  preferred_name: string;
  email: string;
  vendor_number: string;
  phone: string;
  pronouns: string;
  affiliation: string;
  person_type: string;
  status: string;
  is_siena_employee: boolean;
  publicity_headshot_url: string;
  performance_interests:string[];technical_interests:string[];vocal_range:string;instruments:string;special_skills:string;performance_experience:string;technical_experience:string;certifications_training:string;dance_styles:string[];dance_experience:string;
};

type RoleAssignment = {
  id: string;
  role_id: string;
  person_id: string;
  status: string;
  confirmation_status: string;
  notes: string;
  is_guest_artist: boolean;
  playbill_sync_status: string;
  guest_artist_sync_status: string;
  assignment_kind: string;
};

type PersonNote = {
  id: string;
  person_id: string;
  project_id: string | null;
  visibility: string;
  note: string;
  is_pinned: boolean;
  created_at: string;
};

type ExternalLink = {
  id: string;
  local_entity_id: string;
  external_id: string;
  sync_status: string;
  metadata: Record<string, unknown>;
};

type BudgetAccessRow = {
  id: string;
  role_assignment_id: string;
  budget_project_id: string | null;
  production_category_id: string | null;
  access_not_required: boolean;
  budget_user_id: string | null;
  derived_access_scope_id: string | null;
  status: "pending_account" | "granted" | "exempt";
};

type GuestArtistOffboarding = {
  id: string;
  role_assignment_id: string;
  effective_on: string;
  original_contract_value: number;
  paid_amount: number;
  released_amount: number;
  status: string;
  integration_results: Record<string, unknown>;
};

type ProjectLocation = {
  id: string;
  location_id: string;
  locations: {
    id: string;
    name: string;
    building: string;
    room: string;
    is_active: boolean;
  } | null;
};

function titleCase(value: string) {
  return value
    .split("_")
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatCurrency(value: number) {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function parseDate(value: string | null) {
  if (!value) {
    return null;
  }

  return new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value);
}

function addDays(value: Date, days: number) {
  return new Date(value.getTime() + days * DAY_MS);
}

function daysBetween(start: Date, end: Date) {
  return Math.max(0, Math.floor((end.getTime() - start.getTime()) / DAY_MS));
}

function formatDate(value: string | null) {
  const date = parseDate(value);
  if (!date) {
    return "Unscheduled";
  }

  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(date);
}

function formatDateTime(value: string | null) {
  const date = parseDate(value);
  if (!date) {
    return "TBD";
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

function sortableEventTime(item: CalendarItem) {
  return parseDate(item.starts_at) ?? parseDate(item.due_at) ?? parseDate(item.ends_at);
}

function compareRunOfShowItems(left: CalendarItem, right: CalendarItem) {
  const leftTime = sortableEventTime(left);
  const rightTime = sortableEventTime(right);
  const leftTimestamp = leftTime?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const rightTimestamp = rightTime?.getTime() ?? Number.MAX_SAFE_INTEGER;

  if (leftTimestamp !== rightTimestamp) {
    return leftTimestamp - rightTimestamp;
  }

  const leftOrder = left.run_of_show_order ?? Number.MAX_SAFE_INTEGER;
  const rightOrder = right.run_of_show_order ?? Number.MAX_SAFE_INTEGER;
  if (leftOrder !== rightOrder) {
    return leftOrder - rightOrder;
  }

  const cueCompare = left.cue_number.localeCompare(right.cue_number, undefined, { numeric: true });
  if (cueCompare !== 0) {
    return cueCompare;
  }

  return left.title.localeCompare(right.title);
}

function normalizeMatchValue(value: string) {
  return value.trim().toLowerCase();
}

function suggestedGuestArtistMatches(person: Person | undefined, guestArtists: TheatreBudgetGuestArtist[]) {
  if (!person) {
    return [];
  }

  const personEmail = normalizeMatchValue(person.email);
  const personName = normalizeMatchValue(person.full_name);

  return guestArtists
    .filter((artist) => {
      const artistEmail = normalizeMatchValue(artist.email ?? "");
      const artistName = normalizeMatchValue(artist.display_name);
      return (personEmail && artistEmail === personEmail) || (personName && artistName === personName);
    })
    .slice(0, 3);
}

function formatItemDates(item: CalendarItem) {
  const start = formatDate(item.starts_at);
  const end = formatDate(item.ends_at);
  const due = formatDate(item.due_at);

  if (item.starts_at && item.ends_at) {
    return `${start} to ${end}`;
  }

  if (item.starts_at) {
    return `Starts ${start}`;
  }

  if (item.due_at) {
    return `Due ${due}`;
  }

  return "Unscheduled";
}

function itemRange(item: CalendarItem) {
  const start = parseDate(item.starts_at) ?? parseDate(item.due_at) ?? parseDate(item.ends_at);
  const end = parseDate(item.ends_at) ?? parseDate(item.due_at) ?? parseDate(item.starts_at);

  if (!start || !end) {
    return null;
  }

  return { start, end: end < start ? start : end };
}

function sectionRange(items: CalendarItem[]) {
  const ranges = items.map(itemRange).filter((range): range is { start: Date; end: Date } => Boolean(range));

  if (!ranges.length) {
    return null;
  }

  return {
    start: new Date(Math.min(...ranges.map((range) => range.start.getTime()))),
    end: new Date(Math.max(...ranges.map((range) => range.end.getTime())))
  };
}

function buildGanttSections(items: CalendarItem[], groups: TimelineGroup[]) {
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  const sections: GanttSection[] = groups
    .map((group) => {
      const childItems = items.filter((item) => item.timeline_group_id === group.id);
      return {
        group,
        items: childItems,
        range: sectionRange(childItems)
      };
    })
    .filter((section) => section.items.length || section.group.is_active);

  const ungroupedItems = items.filter((item) => !item.timeline_group_id || !groupsById.has(item.timeline_group_id));
  if (ungroupedItems.length) {
    sections.push({
      group: null,
      items: ungroupedItems,
      range: sectionRange(ungroupedItems)
    });
  }

  return sections;
}

function getTimeline(project: Project, items: CalendarItem[]) {
  const ranges = items.map(itemRange).filter((range): range is { start: Date; end: Date } => Boolean(range));
  const projectStart = parseDate(project.starts_on);
  const projectEnd = parseDate(project.ends_on);
  const starts = [projectStart, ...ranges.map((range) => range.start)].filter((date): date is Date => Boolean(date));
  const ends = [projectEnd, ...ranges.map((range) => range.end)].filter((date): date is Date => Boolean(date));
  const start = starts.length
    ? new Date(Math.min(...starts.map((date) => date.getTime())))
    : new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
  const end = ends.length ? new Date(Math.max(...ends.map((date) => date.getTime()))) : addDays(start, 84);
  const totalWeeks = Math.max(4, Math.min(32, Math.ceil((daysBetween(start, end) + 1) / 7)));

  return {
    start,
    end: addDays(start, totalWeeks * 7),
    weeks: Array.from({ length: totalWeeks }, (_, index) => addDays(start, index * 7))
  };
}

function PublicRoleDescriptionField({ value }: { value?: string }) {
  return (
    <label className="field public-role-description-field">
      <span>Public role description (optional)</span>
      <textarea name="publicDescription" rows={3} maxLength={2500} defaultValue={value} />
      <small>Students can see this on audition forms and in new offers and agreements. Keep internal notes out of this field.</small>
    </label>
  );
}

export default async function ProjectWorkspacePage({
  projectId,
  workspace,
  query
}: {
  projectId: string;
  workspace: ProjectWorkspaceKey;
  query?: { error?: string; success?: string };
}) {
  await requireUser();
  const supabase = await createSupabaseServerClient();
  const [{ data: project }, { data: appRole }, { data: managesCloseout }] = await Promise.all([
    supabase
      .from("projects")
      .select("id, title, project_type, status, starts_on, ends_on, poster_image_url, operations_suspended")
      .eq("id", projectId)
      .maybeSingle(),
    supabase.rpc("get_user_role"),
    workspace === "overview" ? supabase.rpc("has_project_role", { target_project_id: projectId, allowed_roles: ["project_manager", "producer"] }) : Promise.resolve({ data: false }),
  ]);

  if (!project) {
    notFound();
  }

  const typedProject = project as Project;
  const archived = isArchivedProduction(typedProject);
  const operationsEnabled = projectOperationsEnabled(typedProject);
  const needsCalendar = ["calendar", "timeline", "run-of-show"].includes(workspace);
  const needsRoles = ["overview", "roles", "people", "integrations"].includes(workspace);
  const needsPeople = ["overview", "roles", "people"].includes(workspace);
  const needsAssignments = ["overview", "roles", "people", "integrations"].includes(workspace);
  const needsCalendarSetup = workspace === "calendar";
  const needsTimelineGroups = workspace === "calendar" || workspace === "timeline";
  const needsRoleSetup = workspace === "roles";
  const [
    { data: calendarItems },
    { data: projectRoles },
    { data: people },
    { data: roleAssignments },
    { data: projectLocations },
    { data: timelineGroups },
    departments,
    locations,
    calendarItemTypes,
    roleGroups
  ] = await Promise.all([
    needsCalendar ? supabase
      .from("calendar_items")
      .select(
        "id, title, item_type, starts_at, ends_at, due_at, all_day, status, description, department, department_id, location, location_id, timeline_group_id, is_run_of_show_relevant, run_of_show_order, cue_number, duration_minutes, run_of_show_notes"
      )
      .eq("project_id", typedProject.id)
      .order("starts_at", { ascending: true }) : Promise.resolve({ data: [] }),
    needsRoles ? supabase
      .from("project_roles")
      .select("id, name, role_group, department, public_description, playbill_sync_status, sync_notes, budget_access_expected, allows_multiple_assignments, assignment_capacity")
      .eq("project_id", typedProject.id)
      .order("role_group", { ascending: true })
      .order("name", { ascending: true }) : Promise.resolve({ data: [] }),
    needsPeople ? supabase
      .from("people")
      .select("id, full_name, display_name, first_name, middle_name, last_name, preferred_name, email, vendor_number, phone, pronouns, affiliation, person_type, status, is_siena_employee, publicity_headshot_url, performance_interests, technical_interests, vocal_range, instruments, special_skills, performance_experience, technical_experience, certifications_training, dance_styles, dance_experience")
      .order("full_name", { ascending: true }) : Promise.resolve({ data: [] }),
    needsAssignments ? supabase
      .from("role_assignments")
      .select(
        "id, role_id, person_id, status, confirmation_status, notes, is_guest_artist, playbill_sync_status, guest_artist_sync_status, assignment_kind"
      )
      .eq("project_id", typedProject.id)
      .order("created_at", { ascending: true }) : Promise.resolve({ data: [] }),
    needsCalendarSetup ? supabase
      .from("project_locations")
      .select("id, location_id, locations(id, name, building, room, is_active)")
      .eq("project_id", typedProject.id)
      .order("sort_order", { ascending: true }) : Promise.resolve({ data: [] }),
    needsTimelineGroups ? supabase
      .from("project_timeline_groups")
      .select("id, name, slug, description, color_key, sort_order, is_active")
      .eq("project_id", typedProject.id)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true }) : Promise.resolve({ data: [] }),
    needsCalendarSetup || needsRoleSetup ? fetchActiveDepartments() : Promise.resolve([]),
    needsCalendarSetup ? fetchActiveLocations() : Promise.resolve([]),
    needsCalendarSetup ? fetchActiveReferenceValues("calendar_item_type") : Promise.resolve([]),
    needsRoleSetup ? fetchActiveReferenceValues("role_group") : Promise.resolve([])
  ]);

  const items = (calendarItems ?? []) as CalendarItem[];
  const roles = (projectRoles ?? []) as ProjectRole[];
  const peopleRows = (people ?? []) as Person[];
  const assignmentRows = (roleAssignments ?? []) as RoleAssignment[];
  const { data: guestArtistOffboardings } = workspace === "roles" && appRole === "owner" && assignmentRows.length
    ? await supabase
        .from("guest_artist_offboardings")
        .select("id, role_assignment_id, effective_on, original_contract_value, paid_amount, released_amount, status, integration_results")
        .in("role_assignment_id", assignmentRows.map((assignment) => assignment.id))
    : { data: [] };
  const offboardingByAssignmentId = new Map(
    ((guestArtistOffboardings ?? []) as GuestArtistOffboarding[]).map((offboarding) => [offboarding.role_assignment_id, offboarding])
  );
  const { data: projectOptions } = await supabase
    .from("projects")
    .select("id, title, status")
    .order("title", { ascending: true });
  const switcherProjects = (projectOptions ?? []).filter((project) => project.id === typedProject.id || !isArchivedProduction(project));
  const reusableRoleProjects = (projectOptions ?? []).filter((project) => project.id !== typedProject.id);
  const projectPersonIds = Array.from(new Set(
    assignmentRows
      .filter((assignment) => !["declined", "withdrawn"].includes(assignment.status))
      .map((assignment) => assignment.person_id)
  ));
  const { data: personNotes } = workspace === "people" && projectPersonIds.length
    ? await supabase
        .from("person_notes")
        .select("id, person_id, project_id, visibility, note, is_pinned, created_at")
        .in("person_id", projectPersonIds)
        .order("is_pinned", { ascending: false })
        .order("created_at", { ascending: false })
    : { data: [] };
  const { data: personManagementDetails } = workspace === "people" && projectPersonIds.length
    ? await supabase
        .from("person_management_details")
        .select("person_id, notes")
        .in("person_id", projectPersonIds)
    : { data: [] };
  const { data: guestArtistLinks } = ["overview", "roles", "people", "integrations"].includes(workspace) && assignmentRows.length
    ? await supabase
        .from("external_links")
        .select("id, local_entity_id, external_id, sync_status, metadata")
        .eq("local_entity_type", "role_assignment")
        .eq("external_app", "theatre_budget")
        .eq("external_schema", "app_theatre_budget")
        .eq("external_table", "guest_artists")
        .in(
          "local_entity_id",
          assignmentRows.map((assignment) => assignment.id)
        )
    : { data: [] };
  const { data: assignmentBudgetAccess } = ["overview", "roles"].includes(workspace) && assignmentRows.length
    ? await supabase
        .from("role_assignment_budget_access")
        .select("id, role_assignment_id, budget_project_id, production_category_id, access_not_required, budget_user_id, derived_access_scope_id, status")
        .in("role_assignment_id", assignmentRows.map((assignment) => assignment.id))
        .eq("active", true)
    : { data: [] };
  const { data: assignmentPlaybillLinks } = ["roles", "integrations"].includes(workspace) && assignmentRows.length
    ? await supabase
        .from("external_links")
        .select("id, local_entity_id, external_id, external_table, sync_status, metadata")
        .eq("local_entity_type", "role_assignment")
        .eq("external_app", "playbill")
        .eq("external_schema", "app_playbill")
        .in(
          "local_entity_id",
          assignmentRows.map((assignment) => assignment.id)
        )
    : { data: [] };
  const { data: projectRolePlaybillLinks } = ["roles", "integrations"].includes(workspace) && roles.length
    ? await supabase
        .from("external_links")
        .select("id, local_entity_id, external_id, sync_status, metadata")
        .eq("local_entity_type", "project_role")
        .eq("external_app", "playbill")
        .eq("external_schema", "app_playbill")
        .eq("external_table", "show_roles")
        .in("local_entity_id", roles.map((role) => role.id))
    : { data: [] };
  const needsPlaybillWorkspace = workspace === "overview" || workspace === "roles" || workspace === "integrations";
  const needsBudgetWorkspace = needsPlaybillWorkspace || workspace === "people";
  const [{ data: playbillLinks }, { data: budgetProjectLinks }, theatreBudgetGuestArtists, playbillShows, theatreBudgetProjects] = await Promise.all([
    needsPlaybillWorkspace ? supabase
      .from("external_links")
      .select("id, external_id, sync_status, metadata")
      .eq("local_entity_type", "project")
      .eq("local_entity_id", typedProject.id)
      .eq("external_app", "playbill")
      .eq("external_schema", "app_playbill")
      .eq("external_table", "shows") : Promise.resolve({ data: [] }),
    needsBudgetWorkspace ? supabase
      .from("external_links")
      .select("id, external_id, sync_status, metadata")
      .eq("local_entity_type", "project")
      .eq("local_entity_id", typedProject.id)
      .eq("external_app", "theatre_budget")
      .eq("external_schema", "app_theatre_budget")
      .eq("external_table", "projects")
      .order("created_at", { ascending: false })
      .limit(1) : Promise.resolve({ data: [] }),
    workspace === "roles" ? fetchTheatreBudgetGuestArtists() : Promise.resolve({ data: [], error: null }),
    needsPlaybillWorkspace ? fetchPlaybillShows() : Promise.resolve({ data: [], error: null }),
    workspace === "integrations" ? fetchTheatreBudgetProjects() : Promise.resolve({ data: [], error: null })
  ]);
  const notes = (personNotes ?? []) as PersonNote[];
  const playbillLink = ((playbillLinks ?? []) as Array<Pick<ExternalLink, "id" | "external_id" | "sync_status" | "metadata">>)[0];
  const linkedPlaybillShow = playbillLink
    ? playbillShows.data.find((show) => show.id === playbillLink.external_id) ?? null
    : null;
  const linkedPlaybillMetadata = playbillLink?.metadata ?? {};
  const budgetProjectLink = ((budgetProjectLinks ?? []) as Array<Pick<ExternalLink, "id" | "external_id" | "sync_status" | "metadata">>)[0];
  const linkedBudgetProject = budgetProjectLink
    ? theatreBudgetProjects.data.find((project) => project.id === budgetProjectLink.external_id) ?? null
    : null;
  const theatreBudgetDepartments = budgetProjectLink && workspace === "roles"
    ? await fetchTheatreBudgetProjectDepartments(String(budgetProjectLink.external_id))
    : { data: [], error: null };
  const linkedPlaybillRoles = needsPlaybillWorkspace && linkedPlaybillShow ? await fetchPlaybillShowRoles(linkedPlaybillShow.id) : [];
  const budgetLinks = (guestArtistLinks ?? []) as ExternalLink[];
  const theatreBudgetContractSummaries = ["roles", "people"].includes(workspace) && budgetLinks.length
    ? await fetchTheatreBudgetContractSummaries([...new Set(budgetLinks.map((link) => link.external_id))])
    : { data: [], error: null };
  const budgetContractsByGuestArtistId = new Map<string, typeof theatreBudgetContractSummaries.data>();
  for (const contract of theatreBudgetContractSummaries.data) {
    const rows = budgetContractsByGuestArtistId.get(contract.guest_artist_id) ?? [];
    rows.push(contract);
    budgetContractsByGuestArtistId.set(contract.guest_artist_id, rows);
  }
  const playbillAssignmentLinks = (assignmentPlaybillLinks ?? []) as Array<ExternalLink & { external_table: string }>;
  const playbillRoleLinksByRoleId = new Map(
    ((projectRolePlaybillLinks ?? []) as ExternalLink[]).map((link) => [link.local_entity_id, link])
  );
  const linkedPlaybillRoleIds = new Set([
    ...((projectRolePlaybillLinks ?? []) as ExternalLink[]).map((link) => link.external_id),
    ...playbillAssignmentLinks.filter((link) => link.external_table === "show_roles").map((link) => link.external_id)
  ]);
  const playbillOnlyRoles = linkedPlaybillRoles.filter((role) => !linkedPlaybillRoleIds.has(role.id));
  const roleSyncFailures = roles.filter((role) => role.playbill_sync_status === "failed");
  const roleMismatches = roles.filter((role) => {
    const link = playbillRoleLinksByRoleId.get(role.id);
    return link && String(link.metadata.role_name ?? "").trim() !== role.name.trim();
  });
  const assignmentSyncFailures = assignmentRows.filter((assignment) => assignment.playbill_sync_status === "failed");
  const budgetLinksByAssignmentId = new Map(budgetLinks.map((link) => [link.local_entity_id, link]));
  const budgetAccessByAssignmentId = new Map<string, BudgetAccessRow[]>();
  for (const access of (assignmentBudgetAccess ?? []) as BudgetAccessRow[]) {
    const rows = budgetAccessByAssignmentId.get(access.role_assignment_id) ?? [];
    rows.push(access);
    budgetAccessByAssignmentId.set(access.role_assignment_id, rows);
  }
  const budgetRequiredRoleIds = new Set(
    roles.filter((role) => role.budget_access_expected).map((role) => role.id)
  );
  const missingBudgetAccessAssignments = assignmentRows.filter(
    (assignment) => budgetRequiredRoleIds.has(assignment.role_id)
      && !(budgetAccessByAssignmentId.get(assignment.id)?.length)
  );
  const readiness=workspace==="overview"&&operationsEnabled?await loadProjectReadiness(typedProject.id,[...new Set(roles.map((role)=>role.role_group))].sort(),assignmentRows.filter((assignment)=>assignment.is_guest_artist).length):null;
  const overviewNotifications = workspace === "overview" && operationsEnabled ? await Promise.all([
    supabase.from("project_publicity_submissions").select("id,status,updated_at,people(full_name)").eq("project_id", typedProject.id).eq("status", "person_approved").order("updated_at", { ascending: false }),
    supabase.from("role_acceptance_requests").select("id,status,submitted_at,people(full_name)").eq("project_id", typedProject.id).in("status", ["accepted", "declined"]).order("submitted_at", { ascending: false }).limit(8),
    supabase.from("audition_submissions").select("id,google_calendar_sync_error,people(full_name)").eq("project_id", typedProject.id).eq("google_calendar_sync_status", "failed")
  ]) : null;
  const playbillShowRoleLinksByAssignmentId = new Map(
    playbillAssignmentLinks
      .filter((link) => link.external_table === "show_roles")
      .map((link) => [link.local_entity_id, link])
  );
  const playbillRequestLinksByAssignmentId = new Map(
    playbillAssignmentLinks
      .filter((link) => link.external_table === "submission_requests")
      .map((link) => [link.local_entity_id, link])
  );
  const budgetGuestArtistsById = new Map(theatreBudgetGuestArtists.data.map((artist) => [artist.id, artist]));
  const budgetProjectId = budgetProjectLink?.sync_status !== "disabled" ? budgetProjectLink?.external_id : undefined;
  const budgetContractByGuestArtistId = new Map<string, (typeof theatreBudgetContractSummaries.data)[number]>();
  for (const contract of theatreBudgetContractSummaries.data) {
    if (!budgetProjectId || budgetContractByGuestArtistId.has(contract.guest_artist_id)) continue;
    if (contract.production_project_id === budgetProjectId ||
        (contract.engagement_type === "temporary_employee" && contract.associated_production_ids.includes(budgetProjectId))) {
      budgetContractByGuestArtistId.set(contract.guest_artist_id, contract);
    }
  }
  const rolesById = new Map(roles.map((role) => [role.id, role]));
  const peopleById = new Map(peopleRows.map((person) => [person.id, person]));
  const activeAssignmentCountByRoleId = new Map<string, number>();
  for (const assignment of assignmentRows.filter((item) => !["declined", "withdrawn"].includes(item.status))) {
    activeAssignmentCountByRoleId.set(assignment.role_id, (activeAssignmentCountByRoleId.get(assignment.role_id) ?? 0) + 1);
  }
  const assignedPersonIds = new Set(assignmentRows.map((assignment) => assignment.person_id));
  const assignedBudgetArtistIds = new Set(budgetLinks.map((link) => link.external_id));
  const availableAssignmentRoles = roles
    .filter((role) => {
      const assigned = activeAssignmentCountByRoleId.get(role.id) ?? 0;
      if (!role.allows_multiple_assignments) return assigned === 0;
      return role.assignment_capacity === null || assigned < role.assignment_capacity;
    })
    .sort((left, right) => left.name.localeCompare(right.name));
  const sortedPeople = [...peopleRows].sort((left, right) => left.full_name.localeCompare(right.full_name));
  const sortedProjectPersonIds = [...projectPersonIds].sort((left, right) =>
    (peopleById.get(left)?.full_name ?? "").localeCompare(peopleById.get(right)?.full_name ?? "")
  );
  const managementNotesByPersonId = new Map(
    (personManagementDetails ?? []).map((detail) => [detail.person_id, String(detail.notes ?? "")])
  );
  const projectDirectoryPeople: DirectoryPerson[] = sortedProjectPersonIds.flatMap((personId) => {
    const person = peopleById.get(personId);
    if (!person) return [];
    const personAssignments = assignmentRows.filter(
      (assignment) => assignment.person_id === personId && !["declined", "withdrawn"].includes(assignment.status)
    );
    const personNoteRows = notes.filter((note) => note.person_id === personId);
    return [{
      id: person.id,
      fullName: person.full_name,
      firstName: person.first_name ?? "",
      middleName: person.middle_name ?? "",
      lastName: person.last_name ?? "",
      preferredName: person.preferred_name ?? "",
      pronouns: person.pronouns ?? "",
      email: person.email ?? "",
      vendorNumber: person.vendor_number ?? "",
      phone: person.phone ?? "",
      affiliation: person.affiliation ?? "",
      personType: person.person_type ?? "person",
      isSienaEmployee: Boolean(person.is_siena_employee),
      status: person.status ?? "active",
      headshotUrl: person.publicity_headshot_url ?? "",
      managementNotes: managementNotesByPersonId.get(person.id) ?? "",
      performanceInterests:person.performance_interests??[],technicalInterests:person.technical_interests??[],vocalRange:person.vocal_range??"",instruments:person.instruments??"",specialSkills:person.special_skills??"",performanceExperience:person.performance_experience??"",technicalExperience:person.technical_experience??"",certificationsTraining:person.certifications_training??"",danceStyles:person.dance_styles??[],danceExperience:person.dance_experience??"",
      noteCount: personNoteRows.length,
      projectCount: 1,
      roles: personAssignments.map((assignment) => {
        const role = rolesById.get(assignment.role_id);
        const budgetLink = budgetLinksByAssignmentId.get(assignment.id);
        const budgetContract = budgetLink && budgetLink.sync_status !== "disabled" ? budgetContractByGuestArtistId.get(budgetLink.external_id) : null;
        const temporary = budgetContract?.engagement_type === "temporary_employee";
        return {
          id: assignment.id,
          name: role?.name ?? "Unknown role",
          group: role?.role_group ?? "other",
          status: temporary ? assignment.status : budgetContract?.workflow_status ?? assignment.status,
          statusLabel: temporary ? `${titleCase(assignment.status)} · ${temporaryEmployeeOnboardingLabel(budgetContract)}` : budgetContract ? `Contract: ${displayStatus(budgetContract.workflow_status)}` : undefined,
          projectTitle: typedProject.title,
          guestArtist: assignment.is_guest_artist
        };
      }),
      notes: personNoteRows.map((note) => ({
        id: note.id,
        note: note.note,
        visibility: note.visibility,
        pinned: note.is_pinned
      }))
    }];
  });
  const sortedBudgetGuestArtists = [...theatreBudgetGuestArtists.data].sort((left, right) =>
    left.display_name.localeCompare(right.display_name)
  );
  const runRows = items.filter((item) => item.is_run_of_show_relevant).sort(compareRunOfShowItems);
  const projectLocationRows = (projectLocations ?? []) as unknown as ProjectLocation[];
  const groups = (timelineGroups ?? []) as TimelineGroup[];
  const activeGroups = groups.filter((group) => group.is_active);
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  const linkedLocationIds = new Set(projectLocationRows.map((projectLocation) => projectLocation.location_id));
  const availableProjectLocations = locations.filter((location) => !linkedLocationIds.has(location.id));
  const timeline = getTimeline(typedProject, items);
  const ganttSections = buildGanttSections(items, groups);
  const serializedGanttSections: ProjectGanttSection[] = ganttSections.map((section) => ({
    id: section.group?.id ?? "ungrouped",
    name: section.group?.name ?? "Ungrouped",
    color_key: section.group?.color_key ?? "gray",
    is_active: section.group?.is_active ?? true,
    is_ungrouped: !section.group,
    items: section.items.map((item) => ({
      id: item.id,
      title: item.title,
      item_type: item.item_type,
      department: item.department,
      location: item.location,
      starts_at: item.starts_at,
      ends_at: item.ends_at,
      due_at: item.due_at
    })),
    range: section.range
      ? {
          start: section.range.start.toISOString(),
          end: section.range.end.toISOString()
        }
      : null
  }));

  return (
    <div className="page workspace-page">
      <div className="page-header">
        <div>
          <p className="eyebrow">{titleCase(typedProject.project_type)}</p>
          <h1>{typedProject.title}</h1>
          <p className="muted">
            {titleCase(typedProject.status)} · {formatDate(typedProject.starts_on)} to {formatDate(typedProject.ends_on)}
          </p>
        </div>
        <div className="top-actions">
          <ProjectSwitcher currentProjectId={typedProject.id} workspace={workspace} projects={switcherProjects.length ? switcherProjects : [{ id: typedProject.id, title: typedProject.title }]} />
          <Link className="button secondary" href={`/projects/${typedProject.id}/setup`}>
            Project Setup
          </Link>
          <Link className="button" href={`/projects/${typedProject.id}/publicity`}>
            Publicity
          </Link>
          <Link className="button" href={`/projects/${typedProject.id}/auditions`}>
            Auditions
          </Link>
          <Link className="button secondary" href={`/projects/${typedProject.id}/google-groups`}>
            Google Groups
          </Link>
          <Link className="button secondary" href="/projects">
            Projects
          </Link>
          {workspace === "overview" && (appRole === "owner" || managesCloseout) ? <Link className="button secondary" href={`/projects/${typedProject.id}/closeout`}>{archived ? "Reopen Production" : operationsEnabled ? "Close Production" : "Resume Operations"}</Link> : null}
          {!archived && <form action={deleteProjectAction}>
            <input name="projectId" type="hidden" value={typedProject.id} />
            <button className="button danger" type="submit">
              Delete Project
            </button>
          </form>}
        </div>
      </div>

      <FeedbackBanner error={query?.error} success={query?.success} floating />
      {!operationsEnabled && <p className="setup-success" role="status">{archived ? "This production is in the archive. Its records are still available." : "This production is reopened, but live operations are paused."}{archived ? <> <Link href="/projects?view=archive">View the Production Archive</Link></> : null}</p>}

      <ProjectWorkspaceNav projectId={typedProject.id} active={workspace} />

      <section className="workspace-summary" aria-label="Project summary" hidden={workspace !== "overview"}>
        <div>
          <span>{roles.length}</span>
          <p>Project Roles</p>
        </div>
        <div>
          <span>{assignmentRows.length}</span>
          <p>Assignments</p>
        </div>
        <div>
          <span>{projectPersonIds.length}</span>
          <p>Project People</p>
        </div>
        <div>
          <span>{assignmentRows.filter((assignment) => assignment.is_guest_artist).length}</span>
          <p>Guest Artists</p>
        </div>
      </section>

      {workspace === "overview" ? (
        <>{readiness && <ProjectReadinessChecklist readiness={readiness} projectId={typedProject.id}/>}
        {operationsEnabled && <section className="panel workspace-section">
          <WorkspaceHeading context="Needs your attention" title="Project Notifications" description="Open a notice to review participant activity or resolve an integration issue." />
          <div className="notification-hub">
            <CastingOverviewNotice projectId={typedProject.id}/>
            {(overviewNotifications?.[0].data ?? []).map((item) => {
              const person = item.people as unknown as { full_name?: string } | null;
              return <Link className="notification-row notification-action" href={`/projects/${typedProject.id}/publicity`} key={`bio-${item.id}`}><StatusBadge status="needs_review" label="Editorial review"/><div><strong>{person?.full_name ?? "Participant"} approved their bio</strong><span>Review and lock the final copy in Publicity.</span></div><span aria-hidden="true">→</span></Link>;
            })}
            {(overviewNotifications?.[2].data ?? []).map((item) => {
              const person = item.people as unknown as { full_name?: string } | null;
              return <Link className="notification-row notification-action" href={`/projects/${typedProject.id}/auditions#calendar-sync`} key={`calendar-${item.id}`}><StatusBadge status="failed" label="Calendar"/><div><strong>{person?.full_name ?? "Applicant"} needs calendar follow-up</strong><span>{item.google_calendar_sync_error || "The audition invitation did not synchronize."}</span></div><span aria-hidden="true">→</span></Link>;
            })}
            {roleSyncFailures.length + assignmentSyncFailures.length ? <Link className="notification-row notification-action" href={`/projects/${typedProject.id}/integrations`}><StatusBadge status="failed" label="Playbill"/><div><strong>{roleSyncFailures.length + assignmentSyncFailures.length} integration item{roleSyncFailures.length + assignmentSyncFailures.length === 1 ? "" : "s"} failed</strong><span>Open Integrations to retry or review the provider response.</span></div><span aria-hidden="true">→</span></Link> : null}
            {missingBudgetAccessAssignments.length ? <Link className="notification-row notification-action" href={`/projects/${typedProject.id}/roles`}><StatusBadge status="needs_review" label="Budget"/><div><strong>{missingBudgetAccessAssignments.length} Budget access decision{missingBudgetAccessAssignments.length === 1 ? "" : "s"} needed</strong><span>Choose one or more view-only department budgets, or mark access as not required.</span></div><span aria-hidden="true">→</span></Link> : null}
            {!(overviewNotifications?.[0].data ?? []).length && !(overviewNotifications?.[2].data ?? []).length && !roleSyncFailures.length && !assignmentSyncFailures.length && !missingBudgetAccessAssignments.length ? <p className="setup-success">Publicity, calendar, integration, and budget checks are clear.</p> : null}
          </div>
          {(overviewNotifications?.[1].data ?? []).length ? <details className="notification-activity"><summary>Recent participant activity</summary><div className="compact-list">{(overviewNotifications?.[1].data ?? []).map((item) => { const person = item.people as unknown as { full_name?: string } | null; return <div className="compact-row" key={item.id}><div><strong>{person?.full_name ?? "Participant"}</strong><span>Role {item.status} · {item.submitted_at ? formatDate(item.submitted_at) : "recently"}</span></div><StatusBadge status={item.status}/></div>; })}</div></details> : null}
        </section>}
        <section className="panel workspace-section">
          <div className="section-heading"><div><p className="eyebrow">Project At A Glance</p><h2>Choose your workspace</h2><p className="muted">Open a focused workspace above, or build reusable dashboard views from the modules you use most.</p></div><Link className="button" href={`/projects/${typedProject.id}/dashboards`}>Build a dashboard</Link></div>
          <div className="workspace-summary">
            <div><span>{availableAssignmentRoles.length}</span><p>Vacant Roles</p></div>
            <div><span>{runRows.length}</span><p>Run Items</p></div>
            {operationsEnabled && <><div><span>{roleSyncFailures.length + assignmentSyncFailures.length}</span><p>Sync Warnings</p></div>
            <div><span>{missingBudgetAccessAssignments.length}</span><p>Budget Access Needed</p></div></>}
          </div>
        </section>
        <section className="panel workspace-section">
          <div className="section-heading"><div><p className="eyebrow">Shared artwork</p><h2>Show Poster</h2><p className="muted">Upload once here. A linked Playbill program receives the same optimized image automatically.</p></div></div>
          <ProjectPosterUploader projectId={typedProject.id} currentUrl={typedProject.poster_image_url} playbillLinked={Boolean(playbillLink)}/>
        </section></>
      ) : null}

      <section className="panel workspace-section" id="integrations" hidden={workspace !== "integrations"}>
        <div className="section-heading">
          <div>
            <p className="eyebrow">Integrations</p>
            <h2>Playbill Link</h2>
            <p className="muted">
              Link a draft show, push vacant roles, fill assignments, and reconcile Playbill and Theatre Budget status here.
            </p>
          </div>
        </div>
        <InlineHelp title="What synchronizes automatically"><p>Vacant Production Management roles can be sent to a linked draft Playbill show, and assigning a person fills the linked Playbill role. Published or locked Playbill records are protected from automatic overwrites.</p><p>Guest-artist records link to Theatre Budget without changing non-guest assignments. “Sync and reconcile all” retries safe pending work and reports anything that still needs a person to review.</p></InlineHelp>
        {playbillShows.error ? <p className="setup-warning">{playbillShows.error}</p> : null}
        {linkedPlaybillShow || playbillLink ? (
          <div className="linked-record">
            <div>
              <strong>{linkedPlaybillShow?.title ?? String(linkedPlaybillMetadata.title ?? "Linked Playbill show")}</strong>
              <span>
                {linkedPlaybillShow?.programs?.title
                  ? `${linkedPlaybillShow.programs.title} · `
                  : linkedPlaybillMetadata.program_title
                    ? `${String(linkedPlaybillMetadata.program_title)} · `
                    : ""}
                {linkedPlaybillShow?.status ?? String(linkedPlaybillMetadata.status ?? playbillLink?.sync_status ?? "linked")}
                {linkedPlaybillShow?.venue ? ` · ${linkedPlaybillShow.venue}` : ""}
                {linkedPlaybillShow?.programs?.show_dates ? ` · ${linkedPlaybillShow.programs.show_dates}` : ""}
              </span>
            </div>
            <form action={unlinkPlaybillShowAction}>
              <input name="projectId" type="hidden" value={typedProject.id} />
              <button className="button secondary" type="submit">
                Unlink
              </button>
            </form>
          </div>
        ) : (
          <form action={linkPlaybillShowAction} className="guest-artist-link-form">
            <input name="projectId" type="hidden" value={typedProject.id} />
            <label className="field">
              <span>Existing Playbill show</span>
              <select name="showId" defaultValue="" required>
                <option value="">Choose existing Playbill show</option>
                {playbillShows.data.map((show) => (
                  <option key={show.id} value={show.id}>
                    {show.title}
                    {show.programs?.title ? ` · ${show.programs.title}` : ""}
                    {show.venue ? ` · ${show.venue}` : ""}
                    {show.status ? ` · ${show.status}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit">Link Playbill show</button>
          </form>
        )}
        <div className="integration-panel">
          <div>
            <strong>Theatre Budget project</strong>
            <p className="muted">Use an explicit project link before any Lighting Designer receives project-specific Budget viewer access.</p>
          </div>
          {theatreBudgetProjects.error ? <p className="setup-warning">{theatreBudgetProjects.error}</p> : null}
          {budgetProjectLink ? (
            <div className="linked-record">
              <div>
                <strong>{linkedBudgetProject?.name ?? String(budgetProjectLink.metadata.name ?? "Linked Theatre Budget project")}</strong>
                <span>{linkedBudgetProject?.season ?? String(budgetProjectLink.metadata.season ?? "")}{linkedBudgetProject?.status ? ` · ${linkedBudgetProject.status}` : ""}</span>
              </div>
              <form action={unlinkTheatreBudgetProjectAction}>
                <input name="projectId" type="hidden" value={typedProject.id} />
                <button className="button secondary" type="submit">Unlink</button>
              </form>
            </div>
          ) : (
            <form action={linkTheatreBudgetProjectAction} className="guest-artist-link-form">
              <input name="projectId" type="hidden" value={typedProject.id} />
              <label className="field">
                <span>Existing Theatre Budget project</span>
                <select name="budgetProjectId" defaultValue="" required>
                  <option value="">Choose existing Theatre Budget project</option>
                  {theatreBudgetProjects.data.map((project) => (
                    <option key={project.id} value={project.id}>{project.name}{project.season ? ` · ${project.season}` : ""}{project.status ? ` · ${project.status}` : ""}</option>
                  ))}
                </select>
              </label>
              <button type="submit">Link Theatre Budget project</button>
            </form>
          )}
        </div>
        <div className="integration-panel">
          <div>
            <strong>Role Operations and Integration</strong>
            <p className="muted">One reconciliation view for role slots, assignments, Playbill, and guest-artist Budget links.</p>
          </div>
          <div className="workspace-summary" aria-label="Integration summary">
            <div><span>{playbillRoleLinksByRoleId.size}</span><p>Linked Roles</p></div>
            <div><span>{roles.filter((role) => !playbillRoleLinksByRoleId.has(role.id)).length}</span><p>Unlinked Roles</p></div>
            <div><span>{roleSyncFailures.length + assignmentSyncFailures.length}</span><p>Sync Failures</p></div>
            <div><span>{missingBudgetAccessAssignments.length}</span><p>Budget Access Needed</p></div>
          </div>
          <form action={syncAllProjectIntegrationsAction}>
            <input name="projectId" type="hidden" value={typedProject.id} />
            <button type="submit">Sync and reconcile all</button>
          </form>
          {roleMismatches.length || playbillOnlyRoles.length ? (
            <div className="setup-warning">
              {roleMismatches.length ? `${roleMismatches.length} linked role name mismatch${roleMismatches.length === 1 ? "" : "es"}. ` : ""}
              {playbillOnlyRoles.length ? `${playbillOnlyRoles.length} Playbill-only role${playbillOnlyRoles.length === 1 ? "" : "s"} will not be overwritten automatically.` : ""}
            </div>
          ) : null}
          <div className="compact-list">
            {roles.map((role) => {
              const link = playbillRoleLinksByRoleId.get(role.id);
              const roleAssignmentsForRole = assignmentRows.filter((assignment) => assignment.role_id === role.id);
              return (
                <div className="table-row" key={`integration-${role.id}`}>
                  <div>
                    <strong>{role.name}</strong>
                    <span>{titleCase(role.role_group)} · {roleAssignmentsForRole.length ? `${roleAssignmentsForRole.length} assigned` : "Vacant"}</span>
                  </div>
                  <div className="badge-row">
                    <StatusBadge status={link ? (link.metadata.vacant ? "vacant" : "linked") : role.playbill_sync_status} label={`Playbill ${link ? (link.metadata.vacant ? "Vacant" : "Linked") : titleCase(role.playbill_sync_status)}`} />
                    {role.sync_notes ? <StatusBadge status="needs_review" label="Needs review" /> : null}
                  </div>
                </div>
              );
            })}
          </div>
          {playbillOnlyRoles.length ? (
            <details>
              <summary>Review Playbill-only roles</summary>
              <div className="compact-list">
                {playbillOnlyRoles.map((role) => (
                  <div className="table-row" key={`external-${role.id}`}>
                    <div><strong>{role.role_name}</strong><span>{titleCase(role.category)} · {role.person_id ? "Filled" : "Vacant"}</span></div>
                    <StatusBadge status="needs_review" label="Playbill only" />
                  </div>
                ))}
              </div>
            </details>
          ) : null}
        </div>
      </section>

      <div hidden={workspace !== "calendar"}>
      <ProjectCalendar
        calendarItemTypes={calendarItemTypes.map((itemType) => ({
          id: itemType.id,
          label: itemType.label,
          value: itemType.slug
        }))}
        departments={departments.map((department) => ({
          id: department.id,
          label: department.name,
          value: department.id
        }))}
        items={items}
        locations={locations.map((location) => ({
          id: location.id,
          label: location.name,
          value: location.id
        }))}
        projectId={typedProject.id}
        timelineGroups={activeGroups.map((group) => ({
          id: group.id,
          label: group.name,
          value: group.id,
          isActive: group.is_active
        }))}
      />
      </div>

      <section className="panel workspace-section" id="timeline-groups" hidden={workspace !== "timeline"}>
        <div className="section-heading">
          <div>
            <p className="eyebrow">Planning Core</p>
            <h2>Timeline Groups</h2>
            <p className="muted">
              Group calendar items into project-specific Gantt phases without changing each item&apos;s type.
            </p>
          </div>
        </div>
        <form action={createTimelineGroupAction} className="inline-create reference-create">
          <input name="projectId" type="hidden" value={typedProject.id} />
          <input aria-label="Timeline group name" name="name" placeholder="Rehearsals" required />
          <button type="submit">Add group</button>
        </form>
        <div className="compact-list">
          {groups.length ? (
            groups.map((group) => {
              const attachedCount = items.filter((item) => item.timeline_group_id === group.id).length;

              return (
                <div className="compact-row" key={group.id}>
                  <div>
                    <strong>{group.name}</strong>
                    <span>
                      {attachedCount} item{attachedCount === 1 ? "" : "s"}
                      {!group.is_active ? " · Archived" : ""}
                    </span>
                  </div>
                  {group.is_active ? (
                    <form action={archiveTimelineGroupAction}>
                      <input name="projectId" type="hidden" value={typedProject.id} />
                      <input name="id" type="hidden" value={group.id} />
                      <button className="button secondary" type="submit">
                        Archive
                      </button>
                    </form>
                  ) : null}
                </div>
              );
            })
          ) : (
            <p className="muted">No timeline groups yet.</p>
          )}
        </div>
      </section>

      <section className="panel workspace-section" hidden={workspace !== "calendar"}>
        <div className="section-heading">
          <div>
            <p className="eyebrow">Project Scope</p>
            <h2>Project Locations</h2>
            <p className="muted">
              Add the locations this project is likely to use. Calendar items can still choose their exact location.
            </p>
          </div>
        </div>
        <form action={addProjectLocationAction} className="inline-create reference-create">
          <input name="projectId" type="hidden" value={typedProject.id} />
          <select aria-label="Add project location" name="locationId" defaultValue="" required>
            <option value="">Add location</option>
            {availableProjectLocations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.name}
              </option>
            ))}
          </select>
          <button type="submit">Add</button>
        </form>
        <div className="compact-list">
          {projectLocationRows.length ? (
            projectLocationRows.map((projectLocation) => (
              <div className="compact-row" key={projectLocation.id}>
                <div>
                  <strong>{projectLocation.locations?.name ?? "Unknown location"}</strong>
                  <span>
                    {projectLocation.locations?.building ?? ""}
                    {projectLocation.locations?.room ? ` · ${projectLocation.locations.room}` : ""}
                    {projectLocation.locations && !projectLocation.locations.is_active ? " · Archived" : ""}
                  </span>
                </div>
                <form action={removeProjectLocationAction}>
                  <input name="projectId" type="hidden" value={typedProject.id} />
                  <input name="id" type="hidden" value={projectLocation.id} />
                  <button className="button danger" type="submit">
                    Remove
                  </button>
                </form>
              </div>
            ))
          ) : (
            <p className="muted">No project-level locations yet.</p>
          )}
        </div>
      </section>

      <div className="workspace-grid single" hidden={workspace !== "timeline"}>
        <section className="panel workspace-main" id="gantt">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Production Calendar</p>
              <h2>Gantt</h2>
              <p className="muted">Timeline groups start collapsed. Open a group to inspect its calendar items.</p>
            </div>
          </div>
          <ProjectGantt
            sections={serializedGanttSections}
            timeline={{
              start: timeline.start.toISOString(),
              weeks: timeline.weeks.map((week) => week.toISOString())
            }}
          />
        </section>

      </div>

      <section className="panel workspace-section" hidden={workspace !== "calendar"}>
        <div className="section-heading">
          <div>
            <p className="eyebrow">Production Calendar</p>
            <h2>Calendar Items</h2>
          </div>
        </div>
        <div className="table-list">
          {items.length ? (
            items.map((item) => {
              const itemGroup = item.timeline_group_id ? groupsById.get(item.timeline_group_id) : null;

              return (
                <div className="table-row" key={item.id}>
                  <div>
                    <strong>{item.title}</strong>
                    <span>
                      {titleCase(item.item_type)} · {titleCase(item.status)}
                      {itemGroup ? ` · ${itemGroup.name}${!itemGroup.is_active ? " (Archived)" : ""}` : ""}
                      {item.department ? ` · ${item.department}` : ""}
                      {item.location ? ` · ${item.location}` : ""}
                    </span>
                  </div>
                  <span>{formatItemDates(item)}</span>
                  <form action={deleteCalendarItemAction}>
                    <input name="projectId" type="hidden" value={typedProject.id} />
                    <input name="id" type="hidden" value={item.id} />
                    <button className="button danger" type="submit">
                      Delete
                    </button>
                  </form>
                </div>
              );
            })
          ) : (
            <p className="muted">No calendar items yet.</p>
          )}
        </div>
      </section>

      <div className="grid two workspace-lower">
        <section className="panel" id="roles" hidden={workspace !== "roles"}>
          <div className="section-heading">
            <div>
              <p className="eyebrow">People Structure</p>
              <h2>Roles</h2>
              <p className="muted">Define the roles this project needs before assigning people into them.</p>
            </div>
          </div>
          <form action={createProjectRoleAction} className="inline-create role-create-form">
            <input name="projectId" type="hidden" value={typedProject.id} />
            <input aria-label="Role name" name="name" placeholder="Role name" required />
            <select aria-label="Role group" name="roleGroup" defaultValue="production_team">
              {roleGroups.map((roleGroup) => (
                <option key={roleGroup.id} value={roleGroup.slug}>
                  {roleGroup.label}
                </option>
              ))}
            </select>
            <select aria-label="Department" name="departmentId" defaultValue="">
              <option value="">Department</option>
              {departments.map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name}
                </option>
              ))}
            </select>
            <label className="checkbox-card compact role-budget-toggle">
              <input name="budgetAccessExpected" type="checkbox" />
              <span>
                <strong>Budget access expected</strong>
                <small>Require a department-budget decision when filled.</small>
              </span>
            </label>
            <label className="checkbox-card compact">
              <input name="allowsMultipleAssignments" type="checkbox" />
              <span><strong>Multiple people</strong><small>Keep this role available after the first assignment.</small></span>
            </label>
            <label className="field">
              <span>Capacity</span>
              <input name="assignmentCapacity" type="number" min="2" max="500" placeholder="Unlimited" />
            </label>
            <PublicRoleDescriptionField />
            <button type="submit">Add role</button>
          </form>
          <BulkRoleImport
            projectId={typedProject.id}
            roleGroups={roleGroups.map((roleGroup) => ({ slug: roleGroup.slug, label: roleGroup.label }))}
            existingRoles={roles.map((role) => ({ name: role.name, role_group: role.role_group }))}
            action={bulkCreateProjectRolesAction}
          />
          {reusableRoleProjects?.length ? (
            <form action={copyProjectRolesAction} className="inline-create">
              <input name="projectId" type="hidden" value={typedProject.id} />
              <select name="sourceProjectId" defaultValue="" required>
                <option value="">Reuse all roles from a project</option>
                {reusableRoleProjects.map((sourceProject) => (
                  <option key={sourceProject.id} value={sourceProject.id}>{sourceProject.title}</option>
                ))}
              </select>
              <button type="submit">Copy missing roles</button>
            </form>
          ) : null}
          <div className="compact-list">
            {roles.length ? (
              roles.map((role) => {
                const roleGroupStillActive = roleGroups.some((roleGroup) => roleGroup.slug === role.role_group);
                const playbillRoleLink = playbillRoleLinksByRoleId.get(role.id);

                return (
                  <details className="editable-row" key={role.id}>
                    <summary>
                      <div>
                        <strong>{role.name}</strong>
                        <span>
                          {titleCase(role.role_group)}
                          {role.department ? ` · ${role.department}` : ""}
                          {role.budget_access_expected ? " · Budget access expected" : ""}
                          {role.allows_multiple_assignments ? ` · Multiple people${role.assignment_capacity ? ` (max ${role.assignment_capacity})` : " (unlimited)"}` : " · One person"}
                          {playbillRoleLink ? ` · Playbill ${playbillRoleLink.metadata.vacant ? "vacant" : "filled"}` : ""}
                        </span>
                      </div>
                    </summary>
                    <form action={updateProjectRoleAction} className="role-edit-form">
                      <input name="projectId" type="hidden" value={typedProject.id} />
                      <input name="id" type="hidden" value={role.id} />
                      <input name="existingDepartment" type="hidden" value={role.department} />
                      <label className="field">
                        <span>Role name</span>
                        <input name="name" defaultValue={role.name} required />
                      </label>
                      <label className="field">
                        <span>Role group</span>
                        <select name="roleGroup" defaultValue={role.role_group}>
                          {!roleGroupStillActive ? (
                            <option value={role.role_group}>{titleCase(role.role_group)} (inactive)</option>
                          ) : null}
                          {roleGroups.map((roleGroup) => (
                            <option key={roleGroup.id} value={roleGroup.slug}>
                              {roleGroup.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span>Change department</span>
                        <select name="departmentId" defaultValue="">
                          <option value="">Keep {role.department || "none"}</option>
                          {departments.map((department) => (
                            <option key={department.id} value={department.id}>
                              {department.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="checkbox-card">
                        <input name="budgetAccessExpected" type="checkbox" defaultChecked={role.budget_access_expected} />
                        <span><strong>Budget access expected</strong><small>When this role is filled, the assignment must receive department budgets or be marked not required.</small></span>
                      </label>
                      <label className="checkbox-card">
                        <input name="allowsMultipleAssignments" type="checkbox" defaultChecked={role.allows_multiple_assignments} />
                        <span><strong>Allow multiple people</strong><small>Useful for Ensemble, Stage Crew, Ushers, Band, and other shared role labels.</small></span>
                      </label>
                      <label className="field">
                        <span>Maximum people</span>
                        <input name="assignmentCapacity" type="number" min="2" max="500" defaultValue={role.assignment_capacity ?? ""} placeholder="Unlimited" />
                        <small>Leave blank for unlimited. Existing assignments are protected if you later lower this number.</small>
                      </label>
                      <PublicRoleDescriptionField value={role.public_description} />
                      <button type="submit">Save role</button>
                    </form>
                    {playbillLink && role.playbill_sync_status === "failed" ? (
                      <form action={syncProjectRoleToPlaybillAction} className="role-edit-form">
                        <input name="projectId" type="hidden" value={typedProject.id} />
                        <input name="roleId" type="hidden" value={role.id} />
                        <button type="submit">Retry Playbill role sync</button>
                      </form>
                    ) : null}
                  </details>
                );
              })
            ) : (
              <p className="muted">No roles yet.</p>
            )}
          </div>
        </section>

        <section className="panel" id="people" hidden={workspace !== "people"}>
          <div className="section-heading">
            <div>
              <p className="eyebrow">People Files</p>
              <h2>Add Person</h2>
              <p className="muted">Create durable profiles that can later connect to Playbill, auditions, and recognition.</p>
            </div>
          </div>
          <form action={createPersonAction} className="stacked-form">
            <input name="projectId" type="hidden" value={typedProject.id} />
            <div className="form-row">
              <label className="field">
                <span>Full name</span>
                <input name="fullName" required />
              </label>
              <label className="field">
                <span>Email</span>
                <input name="email" type="email" />
              </label>
            </div>
            <label className="field">
              <span>Vendor / 90#</span>
              <input name="vendorNumber" placeholder="902243554" />
            </label>
            <div className="form-row">
              <label className="field">
                <span>First name</span>
                <input name="firstName" />
              </label>
              <label className="field">
                <span>Last name</span>
                <input name="lastName" />
              </label>
            </div>
            <div className="form-row">
              <label className="field">
                <span>Preferred name</span>
                <input name="preferredName" />
              </label>
              <label className="field">
                <span>Pronouns</span>
                <input name="pronouns" />
              </label>
            </div>
            <div className="form-row">
              <label className="field">
                <span>Phone</span>
                <input name="phone" />
              </label>
              <label className="field">
                <span>Person type</span>
                <select name="personType" defaultValue="person">
                  <option value="person">Person</option>
                  <option value="student">Student</option>
                  <option value="staff">Staff</option>
                  <option value="faculty">Faculty</option>
                  <option value="guest_artist">Guest artist</option>
                  <option value="vendor_contact">Vendor contact</option>
                  <option value="client">Client</option>
                </select>
              </label>
            </div>
            <label className="field">
              <span>Affiliation</span>
              <input name="affiliation" placeholder="Siena student, guest designer, external client..." />
            </label>
            <label className="checkbox-card">
              <input name="isSienaEmployee" type="checkbox" />
              <span><strong>Siena Employee</strong><small>Makes this person eligible for Theatre Budget access without marking them as a guest artist.</small></span>
            </label>
            <button type="submit">Create person</button>
          </form>
        </section>
      </div>

      <section className="panel workspace-section" id="assignments" hidden={workspace !== "roles"}>
        <WorkspaceHeading context="Staffing" title="Role Assignments"
          description="Assign people to project roles individually or in bulk. Guest artist status is tracked per assignment for Theatre Budget." />
        <BulkAssignmentForms
          projectId={typedProject.id}
          roles={availableAssignmentRoles.map((role) => {
            const assigned = activeAssignmentCountByRoleId.get(role.id) ?? 0;
            const remainingCapacity = role.allows_multiple_assignments && role.assignment_capacity !== null ? role.assignment_capacity - assigned : null;
            return { id: role.id, label: `${role.name} (${titleCase(role.role_group)})${role.allows_multiple_assignments ? ` · ${role.assignment_capacity === null ? "multiple" : `${remainingCapacity} opening${remainingCapacity === 1 ? "" : "s"}`}` : ""}`, allowsMultiple: role.allows_multiple_assignments, remainingCapacity };
          })}
          people={sortedPeople.map((person) => ({ id: person.id, label: `${person.full_name}${assignedPersonIds.has(person.id) ? " *" : ""}${person.email ? ` · ${person.email}` : ""}` }))}
          guestArtists={sortedBudgetGuestArtists.map((artist) => ({
            id: artist.id,
            label: `${artist.display_name}${assignedBudgetArtistIds.has(artist.id) ? " *" : ""}${artist.email ? ` · ${artist.email}` : ""}${artist.vendor_number ? ` · Vendor ${artist.vendor_number}` : ""}${!artist.active ? " · Inactive" : ""}`
          }))}
          regularAction={bulkCreateRoleAssignmentsAction}
          budgetAction={bulkAssignTheatreBudgetGuestArtistsAction}
        />
        <InlineHelp title="Guest artists, repeat assignments, and role capacity"><p>Choose Theatre Budget guest artists from the guest-artist search when they already exist there. Use the regular person search for everyone else. Single-person roles disappear when filled. Multi-person roles remain available until their capacity is reached; an asterisk means a person already holds at least one role in this project.</p></InlineHelp>
        <p className="muted">
          Filled single-person roles and full multi-person roles are hidden from new-assignment searches. An asterisk (*) marks people and Theatre Budget guest artists who already hold a role in this project; they remain selectable for additional roles.
        </p>
        {theatreBudgetGuestArtists.error ? <p className="setup-warning">{theatreBudgetGuestArtists.error}</p> : null}
        <details className="integration-panel">
          <summary><strong>Detailed single assignment</strong><span>Use this form when you need status, confirmation, or notes immediately.</span></summary>
        <AssignmentCreateForm
          action={createRoleAssignmentAction}
          projectId={typedProject.id}
          roles={availableAssignmentRoles.map((role) => ({ id: role.id, label: `${role.name} (${titleCase(role.role_group)})${role.allows_multiple_assignments ? " · multiple people" : ""}` }))}
          people={sortedPeople.map((person) => ({
            id: person.id,
            label: `${person.full_name}${assignedPersonIds.has(person.id) ? " *" : ""}${person.email ? ` · ${person.email}` : ""}`,
            isSienaEmployee: Boolean(person.is_siena_employee)
          }))}
        />
        </details>

        <div className="assignment-list">
          {assignmentRows.length ? (
            assignmentRows.map((assignment) => {
              const role = rolesById.get(assignment.role_id);
              const person = peopleById.get(assignment.person_id);
              const budgetLink = budgetLinksByAssignmentId.get(assignment.id);
              const linkedGuestArtist = budgetLink ? budgetGuestArtistsById.get(budgetLink.external_id) : null;
              const budgetContract = budgetLink && budgetLink.sync_status !== "disabled" ? budgetContractByGuestArtistId.get(budgetLink.external_id) : null;
              const temporary = budgetContract?.engagement_type === "temporary_employee";
              const budgetMilestone = temporary ? temporaryEmployeeOnboardingLabel(budgetContract) : budgetContract ? displayStatus(budgetContract.workflow_status) : "";
              const allBudgetContracts = budgetLink ? budgetContractsByGuestArtistId.get(budgetLink.external_id) ?? [] : [];
              const offboarding = offboardingByAssignmentId.get(assignment.id);
              const paidContractAmount = budgetContract?.installments
                .filter((installment) => installment.status === "check_paid")
                .reduce((total, installment) => total + installment.installment_amount, 0) ?? 0;
              const releasableContractAmount = budgetContract?.installments
                .filter((installment) => installment.status === "planned")
                .reduce((total, installment) => total + installment.installment_amount, 0) ?? 0;
              const submittedPaymentAmount = budgetContract?.installments
                .filter((installment) => installment.status === "check_request_submitted")
                .reduce((total, installment) => total + installment.installment_amount, 0) ?? 0;
              const departmentAccess = budgetAccessByAssignmentId.get(assignment.id) ?? [];
              const selectedDepartmentIds = new Set(departmentAccess.map((access) => access.production_category_id).filter((id): id is string => Boolean(id)));
              const budgetAccessExempt = departmentAccess.some((access) => access.access_not_required);
              const budgetAccessPending = departmentAccess.some((access) => access.status === "pending_account");
              const budgetAccessEligible = Boolean(person?.is_siena_employee || role?.budget_access_expected);
              const budgetAccessDecisionRequired = Boolean(role?.budget_access_expected);
              const confirmationExempt = Boolean(assignment.is_guest_artist || person?.is_siena_employee);
              const guestArtistSuggestions = suggestedGuestArtistMatches(person, theatreBudgetGuestArtists.data);
              const playbillShowRoleLink = playbillShowRoleLinksByAssignmentId.get(assignment.id);
              const playbillRequestLink = playbillRequestLinksByAssignmentId.get(assignment.id);

              return (
                <details className="assignment-card" id={`assignment-${assignment.id}`} key={assignment.id}>
                  <summary>
                    <div>
                      <strong>{productionRosterName(person,assignment.person_id)}</strong>
                      <span>
                        {role?.name ?? "Unknown role"} · {titleCase(assignment.assignment_kind)}
                      </span>
                    </div>
                    <div className="badge-row">
                      <StatusBadge
                        status={temporary ? assignment.status : budgetContract?.workflow_status ?? assignment.status}
                        label={temporary ? `${titleCase(assignment.status)} · ${budgetMilestone}` : budgetContract ? `Contract: ${budgetMilestone}` : titleCase(assignment.status)}
                      />
                      {!confirmationExempt ? <StatusBadge status={assignment.confirmation_status} label={`Confirmation ${titleCase(assignment.confirmation_status)}`} /> : null}
                      {assignment.is_guest_artist ? <StatusBadge status="guest_artist" label={temporary ? "Temporary Employee" : "Guest Artist"} /> : null}
                      {offboarding || budgetContract?.engagement_status === "terminated" ? <StatusBadge status="withdrawn" label="Engagement Ended" /> : null}
                      {person?.is_siena_employee ? <StatusBadge status="linked" label="Siena Employee" /> : null}
                      <StatusBadge status={playbillShowRoleLink ? "linked" : assignment.playbill_sync_status} label={`Playbill ${playbillShowRoleLink ? "Linked" : titleCase(assignment.playbill_sync_status)}`} />
                      {(budgetAccessDecisionRequired || departmentAccess.length) ? <StatusBadge status={budgetAccessExempt ? "disabled" : selectedDepartmentIds.size ? budgetAccessPending ? "pending" : "linked" : "not_ready"} label={budgetAccessExempt ? "Budget Access Not Required" : selectedDepartmentIds.size ? `Budget Access ${budgetAccessPending ? "Invite Needed" : `${selectedDepartmentIds.size} Department${selectedDepartmentIds.size === 1 ? "" : "s"}`}` : "Budget Access Needed"} /> : null}
                    </div>
                  </summary>
                  <div className="integration-panel">
                    <div>
                      <strong>Playbill Draft Sync</strong>
                      <p className="muted">
                        Automatic sync creates or updates the Playbill person, show role, and draft bio request.
                        Publicity approval repairs any missing dependency before sending the copy.
                      </p>
                    </div>
                    {playbillLink ? (
                      <div className="linked-record">
                        <div>
                          <strong>
                            {playbillShowRoleLink ? "Linked to Playbill role" : "Ready to sync to Playbill"}
                          </strong>
                          <span>
                            {linkedPlaybillShow?.title ?? String(linkedPlaybillMetadata.title ?? "Linked Playbill show")}
                            {playbillShowRoleLink ? ` · ${String(playbillShowRoleLink.metadata.role_name ?? role?.name ?? "Role")}` : ""}
                            {playbillRequestLink ? " · Bio request ready" : ""}
                          </span>
                        </div>
                        {assignment.playbill_sync_status === "failed" ? (
                          <form action={syncRoleAssignmentToPlaybillAction}>
                            <input name="projectId" type="hidden" value={typedProject.id} />
                            <input name="assignmentId" type="hidden" value={assignment.id} />
                            <button type="submit">Retry Playbill sync</button>
                          </form>
                        ) : null}
                      </div>
                    ) : (
                      <p className="setup-warning">Link this project to a Playbill show before syncing assignments.</p>
                    )}
                  </div>
                  {assignment.is_guest_artist ? (
                    <div className="integration-panel">
                      <div>
                        <strong>Theatre Budget Payee / Contract Record</strong>
                        <p className="muted">
                          One person links to one reusable Theatre Budget guest-artist profile. That profile may have contracts in multiple Budget projects.
                        </p>
                      </div>
                      {theatreBudgetGuestArtists.error ? (
                        <p className="setup-warning">{theatreBudgetGuestArtists.error}</p>
                      ) : theatreBudgetContractSummaries.error ? (
                        <p className="setup-warning">Contract status is unavailable: {theatreBudgetContractSummaries.error}</p>
                      ) : linkedGuestArtist ? (
                        <div className="linked-record">
                          <div>
                            <strong>Linked Theatre Budget record</strong>
                            <span><b>{linkedGuestArtist.display_name}</b></span>
                            <span>
                              {linkedGuestArtist.email ?? "No email"}
                              {linkedGuestArtist.vendor_number ? ` · Vendor ${linkedGuestArtist.vendor_number}` : ""}
                              {!linkedGuestArtist.active ? " · Inactive" : ""}
                              {budgetContract ? ` · ${temporary ? "HR" : "Contract"}: ${budgetMilestone}` : " · No hiring record associated with this production"}
                            </span>
                            <span>Matched by the friendly payee profile shown above; internal record codes are hidden.</span>
                            <div className="compact-list">
                              <strong>Budget projects and contracts</strong>
                              {theatreBudgetContractSummaries.error ? <span>Contract history is unavailable: {theatreBudgetContractSummaries.error}</span> : allBudgetContracts.length ? allBudgetContracts.map((contract) => (
                                <span key={contract.id}>
                                  {contract.production_project_name}{contract.production_project_season ? ` · ${contract.production_project_season}` : ""}
                                  {contract.production_project_id !== contract.project_id ? ` · Accounted in ${contract.project_name}${contract.project_season ? ` (${contract.project_season})` : ""}` : ""}
                                  {contract.contract_role ? ` · ${contract.contract_role}` : ""}
                                  {contract.contract_number ? ` · Contract ${contract.contract_number}` : ""}
                                  {` · ${contract.engagement_type === "temporary_employee" ? temporaryEmployeeOnboardingLabel(contract) : displayStatus(contract.workflow_status)}`}
                                  {contract.engagement_status !== "active" ? ` · ${displayStatus(contract.engagement_status)}` : ""}
                                </span>
                              )) : <span>No Theatre Budget contracts are linked to this payee profile yet.</span>}
                            </div>
                          </div>
                          <div className="top-actions">
                            <a className="button secondary" href={`${THEATRE_BUDGET_SITE_URL.replace(/\/+$/, "")}/guest-artists`} target="_blank" rel="noreferrer">Open Guest Artists directory</a>
                            <form action={unlinkTheatreBudgetGuestArtistAction}>
                              <input name="projectId" type="hidden" value={typedProject.id} />
                              <input name="assignmentId" type="hidden" value={assignment.id} />
                              <button className="button secondary" type="submit">Unlink</button>
                            </form>
                          </div>
                          <details style={{ gridColumn: "1 / -1" }}>
                            <summary>Change linked Theatre Budget profile</summary>
                            <form action={linkTheatreBudgetGuestArtistAction} className="guest-artist-link-form">
                              <input name="projectId" type="hidden" value={typedProject.id} />
                              <input name="assignmentId" type="hidden" value={assignment.id} />
                              <label className="field">
                                <span>Replacement guest-artist profile</span>
                                <select name="guestArtistId" defaultValue={linkedGuestArtist.id} required>
                                  {sortedBudgetGuestArtists.map((artist) => (
                                    <option key={artist.id} value={artist.id}>
                                      {artist.display_name}{artist.email ? ` · ${artist.email}` : ""}{artist.vendor_number ? ` · Vendor ${artist.vendor_number}` : ""}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <button type="submit">Update linked profile</button>
                            </form>
                          </details>
                        </div>
                      ) : (
                        <form action={linkTheatreBudgetGuestArtistAction} className="guest-artist-link-form">
                          <input name="projectId" type="hidden" value={typedProject.id} />
                          <input name="assignmentId" type="hidden" value={assignment.id} />
                          <label className="field">
                            <span>Existing Theatre Budget guest artist</span>
                            <select name="guestArtistId" defaultValue="" required>
                              <option value="">Choose existing guest artist</option>
                              {guestArtistSuggestions.length ? (
                                <optgroup label="Suggested matches">
                                  {[...guestArtistSuggestions].sort((left, right) => left.display_name.localeCompare(right.display_name)).map((artist) => (
                                    <option key={artist.id} value={artist.id}>
                                      {artist.display_name}{assignedBudgetArtistIds.has(artist.id) ? " *" : ""}
                                      {artist.email ? ` · ${artist.email}` : ""}
                                      {!artist.active ? " · Inactive" : ""}
                                    </option>
                                  ))}
                                </optgroup>
                              ) : null}
                              <optgroup label="All guest artists">
                                {sortedBudgetGuestArtists.map((artist) => (
                                  <option key={artist.id} value={artist.id}>
                                    {artist.display_name}{assignedBudgetArtistIds.has(artist.id) ? " *" : ""}
                                    {artist.email ? ` · ${artist.email}` : ""}
                                    {!artist.active ? " · Inactive" : ""}
                                  </option>
                                ))}
                              </optgroup>
                            </select>
                          </label>
                          <button type="submit">Link existing artist</button>
                        </form>
                      )}
                      {!linkedGuestArtist ? (
                        <details>
                          <summary>Create a new Theatre Budget guest artist</summary>
                          <form action={createAndLinkTheatreBudgetGuestArtistAction} className="guest-artist-link-form">
                            <input name="projectId" type="hidden" value={typedProject.id} />
                            <input name="assignmentId" type="hidden" value={assignment.id} />
                            <label className="checkbox-card">
                              <input name="confirmCreate" type="checkbox" required />
                              <span>
                                <strong>Confirm deliberate creation</strong>
                                <small>I checked the existing matches. Create only the identity/contact shell; financial and contract fields stay in Theatre Budget.</small>
                              </span>
                            </label>
                            <button type="submit">Create and link Budget artist</button>
                          </form>
                        </details>
                      ) : null}
                    </div>
                  ) : null}
                  {assignment.is_guest_artist && appRole === "owner" && budgetContract && budgetContract.production_project_id === budgetProjectId ? (
                    <div className="integration-panel">
                      <div>
                        <strong>Guest Artist Offboarding</strong>
                        <p className="muted">Owner-only workflow. It preserves the original contract and paid installments, releases eligible unpaid installments, withdraws the role, stops onboarding/publicity, and records private management notes.</p>
                      </div>
                      {offboarding || budgetContract.engagement_status === "terminated" ? (
                        <div className="linked-record">
                          <div>
                            <strong>Engagement ended{offboarding?.effective_on ? ` ${offboarding.effective_on}` : budgetContract.terminated_on ? ` ${budgetContract.terminated_on}` : ""}</strong>
                            <span>
                              Original agreement {formatCurrency(offboarding?.original_contract_value ?? budgetContract.contract_value)} · Paid {formatCurrency(offboarding?.paid_amount ?? paidContractAmount)} · Released {formatCurrency(offboarding?.released_amount ?? budgetContract.released_amount)}
                            </span>
                            <span>{offboarding?.status === "needs_attention" ? "The financial and assignment changes completed, but an integration follow-up remains." : "Historical record retained. This person is no longer on the active project team."}</span>
                          </div>
                        </div>
                      ) : (
                        <details>
                          <summary>End this guest artist engagement</summary>
                          <form action={offboardGuestArtistAction} className="stacked-form">
                            <input name="projectId" type="hidden" value={typedProject.id} />
                            <input name="assignmentId" type="hidden" value={assignment.id} />
                            <input name="contractId" type="hidden" value={budgetContract.id} />
                            <div className="compact-list">
                              <strong>Financial preview</strong>
                              <span>Original contract: {formatCurrency(budgetContract.contract_value)}</span>
                              <span>Already paid and preserved: {formatCurrency(paidContractAmount)}</span>
                              <span>Planned unpaid balance eligible to release: {formatCurrency(releasableContractAmount)}</span>
                              {submittedPaymentAmount ? <span className="setup-warning">Submitted payment awaiting resolution: {formatCurrency(submittedPaymentAmount)}. Offboarding will stop until this is resolved in Theatre Budget.</span> : null}
                            </div>
                            <label className="field">
                              <span>Effective date</span>
                              <input name="effectiveOn" type="date" defaultValue={easternDateTimeInput(new Date()).slice(0, 10)} required />
                            </label>
                            <label className="field">
                              <span>Private management record</span>
                              <textarea name="privateNotes" rows={5} required placeholder="Document the reason, payment decision, and any follow-up. This is never visible to the guest artist." />
                              <small>Stored only in restricted management records and the owner audit trail.</small>
                            </label>
                            <label className="checkbox-card">
                              <input name="markPersonInactive" type="checkbox" defaultChecked />
                              <span><strong>Mark the person inactive if they have no other active assignments</strong><small>The reusable person record and history remain. Other productions are never changed.</small></span>
                            </label>
                            <label className="checkbox-card">
                              <input name="confirmOffboarding" type="checkbox" required />
                              <span><strong>I understand this ends the live engagement</strong><small>No termination email is sent. Paid history is preserved; planned unpaid installments are cancelled; Playbill is vacated; Google Group and Propared follow-up will be shown.</small></span>
                            </label>
                            <button className="button danger" type="submit" disabled={submittedPaymentAmount > 0}>End engagement and release unpaid balance</button>
                          </form>
                        </details>
                      )}
                    </div>
                  ) : null}
                  {budgetAccessEligible ? (
                    <div className="integration-panel">
                      <div>
                        <strong>Department Budget Access</strong>
                        <p className="muted">Grant view-only access to one or more department budgets. This is separate from the payee/contract record above.</p>
                      </div>
                      {!budgetProjectLink ? (
                        <div className="stacked-form">
                          <p className="setup-warning">Link this Production Management project to its Theatre Budget project in Integrations before assigning department access.</p>
                          <form action={saveTheatreBudgetDepartmentAccessAction}>
                            <input name="projectId" type="hidden" value={typedProject.id} />
                            <input name="assignmentId" type="hidden" value={assignment.id} />
                            <input name="noAccessRequired" type="hidden" value="on" />
                            <button className="button secondary" type="submit">Mark Budget access not required</button>
                          </form>
                        </div>
                      ) : theatreBudgetDepartments.error ? (
                        <p className="setup-warning">Department budgets are unavailable: {theatreBudgetDepartments.error}</p>
                      ) : (
                        <form action={saveTheatreBudgetDepartmentAccessAction} className="stacked-form">
                          <input name="projectId" type="hidden" value={typedProject.id} />
                          <input name="assignmentId" type="hidden" value={assignment.id} />
                          <div className="checkbox-grid">
                            {theatreBudgetDepartments.data.map((department) => (
                              <label className="checkbox-card" key={department.id}>
                                <input name="departmentId" type="checkbox" value={department.id} defaultChecked={selectedDepartmentIds.has(department.id)} />
                                <span><strong>{department.name}</strong><small>View-only access to this department’s budget.</small></span>
                              </label>
                            ))}
                          </div>
                          {!theatreBudgetDepartments.data.length ? <p className="setup-warning">This Theatre Budget project has no active department budget lines yet.</p> : null}
                          <label className="checkbox-card">
                            <input name="noAccessRequired" type="checkbox" defaultChecked={budgetAccessExempt} />
                            <span><strong>No Theatre Budget access required</strong><small>This records the decision and removes any missing-access warning for this assignment.</small></span>
                          </label>
                          {selectedDepartmentIds.size ? <p className={budgetAccessPending ? "setup-warning" : "setup-success"}>{budgetAccessPending ? "Departments are selected. Send the Theatre Budget access link below to create or connect the matching account." : `View-only access is active for ${selectedDepartmentIds.size} department${selectedDepartmentIds.size === 1 ? "" : "s"}.`}</p> : null}
                          <button type="submit">Save department Budget access</button>
                        </form>
                      )}
                      {selectedDepartmentIds.size && !budgetAccessExempt ? <form action={sendTheatreBudgetDepartmentAccessLinkAction}><input name="projectId" type="hidden" value={typedProject.id}/><input name="assignmentId" type="hidden" value={assignment.id}/><button className="button secondary" type="submit">{budgetAccessPending ? "Send" : "Resend"} Theatre Budget access email</button></form> : null}
                    </div>
                  ) : null}
                  {!offboarding && budgetContract?.engagement_status !== "terminated" ? <>
                  <form action={replaceRoleAssignmentPersonAction} className="assignment-edit-form">
                    <input name="projectId" type="hidden" value={typedProject.id} />
                    <input name="assignmentId" type="hidden" value={assignment.id} />
                    <label className="field">
                      <span>Replace assigned person</span>
                      <select name="newPersonId" defaultValue="" required>
                        <option value="">Choose replacement</option>
                        {sortedPeople.filter((candidate) => candidate.id !== assignment.person_id).map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>{candidate.full_name}{assignedPersonIds.has(candidate.id) ? " *" : ""}{candidate.email ? ` · ${candidate.email}` : ""}</option>
                        ))}
                      </select>
                    </label>
                    <button className="button secondary" type="submit">Replace person in this role</button>
                  </form>
                  <form action={updateRoleAssignmentAction} className="assignment-edit-form">
                    <input name="projectId" type="hidden" value={typedProject.id} />
                    <input name="id" type="hidden" value={assignment.id} />
                    <input name="roleId" type="hidden" value={assignment.role_id} />
                    <input name="personId" type="hidden" value={assignment.person_id} />
                    <label className="field">
                      <span>{temporary ? "HR onboarding (from Theatre Budget)" : budgetContract ? "Contract status (from Theatre Budget)" : "Status"}</span>
                      {budgetContract ? (
                        <>
                          <input name="status" type="hidden" value={assignment.status} />
                          <input value={budgetMilestone} readOnly />
                          <small>{temporary ? "The assignment becomes accepted when Theatre Budget marks HR onboarding complete." : "This status is read-only here and updates from the linked Theatre Budget contract."}</small>
                        </>
                      ) : person?.is_siena_employee ? (
                        <>
                          <input name="status" type="hidden" value="accepted" />
                          <input value="Accepted — Siena employment" readOnly />
                          <small>Siena employees hold this role as part of their job, so no offer is required.</small>
                        </>
                      ) : assignment.is_guest_artist ? (
                        <>
                          <input name="status" type="hidden" value={assignment.status} />
                          <input value="Awaiting linked Theatre Budget hiring record" readOnly />
                          <small>Link the person and production in Theatre Budget. Temporary employees are accepted when HR onboarding is complete; contractors are accepted when the signed contract is returned.</small>
                        </>
                      ) : (
                        <select name="status" defaultValue={assignment.status}>
                          <option value="draft">Draft</option>
                          <option value="offered">Offered</option>
                          <option value="accepted">Accepted</option>
                          <option value="declined">Declined</option>
                          <option value="withdrawn">Withdrawn</option>
                        </select>
                      )}
                    </label>
                    {confirmationExempt ? (
                      <label className="field">
                        <span>Role confirmation</span>
                        <input name="confirmationStatus" type="hidden" value="not_required" />
                        <input value="Not required" readOnly />
                        <small>{temporary ? "Completed HR onboarding is the acceptance record." : assignment.is_guest_artist ? "The Theatre Budget hiring record determines acceptance." : "Siena employment is the acceptance record."}</small>
                      </label>
                    ) : (
                      <label className="field">
                        <span>Confirmation</span>
                        <select name="confirmationStatus" defaultValue={assignment.confirmation_status}>
                          <option value="not_sent">Not sent</option>
                          <option value="sent">Sent</option>
                          <option value="accepted">Accepted</option>
                          <option value="declined">Declined</option>
                          <option value="bounced">Bounced</option>
                        </select>
                      </label>
                    )}
                    <label className="field">
                      <span>Assignment type</span>
                      <select name="assignmentKind" defaultValue={assignment.assignment_kind}>
                        <option value="primary">Primary</option>
                        <option value="shared">Shared role</option>
                        <option value="understudy">Understudy</option>
                        <option value="alternate">Alternate</option>
                      </select>
                    </label>
                    <label className="checkbox-card">
                      <input name="isGuestArtist" type="checkbox" defaultChecked={assignment.is_guest_artist} />
                      <span>
                        <strong>Is Guest Artist</strong>
                        <small>Changing this prepares future Theatre Budget guest artist sync.</small>
                      </span>
                    </label>
                    <label className="field assignment-notes-field">
                      <span>Assignment notes</span>
                      <textarea name="notes" rows={3} defaultValue={assignment.notes} />
                    </label>
                    <div className="form-actions">
                      <button type="submit">Save assignment</button>
                    </div>
                  </form>
                  <form action={deleteRoleAssignmentAction}>
                    <input name="projectId" type="hidden" value={typedProject.id} />
                    <input name="id" type="hidden" value={assignment.id} />
                    <button className="button danger" type="submit">
                      Remove assignment
                    </button>
                  </form>
                  </> : null}
                </details>
              );
            })
          ) : (
            <p className="muted">No role assignments yet. Create people and roles, then assign them here.</p>
          )}
        </div>
      </section>

      <section className="panel workspace-section" hidden={workspace !== "people"}>
        <div className="section-heading">
          <div>
            <p className="eyebrow">Project Team</p>
            <h2>{projectDirectoryPeople.length} People</h2>
            <p className="muted">Search the team and select a row to edit contact details, review roles, or add project notes.</p>
          </div>
        </div>
        <PeopleDirectory
          people={projectDirectoryPeople}
          projectId={typedProject.id}
          returnTo={`/projects/${typedProject.id}/people`}
        />
      </section>

      <div className="grid two workspace-lower" hidden={workspace !== "run-of-show"}>
        <section className="panel" id="run-of-show">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Event Flow</p>
              <h2>Run of Show</h2>
              <p className="muted">Run-of-show rows are calendar items marked for this view.</p>
            </div>
          </div>
          <div className="compact-list">
            {runRows.length ? (
              runRows.map((row) => (
                <div className="compact-row" key={row.id}>
                  <div>
                    <strong>
                      {row.cue_number ? `${row.cue_number} · ` : ""}
                      {row.title}
                    </strong>
                    <span>
                      {formatDateTime(row.starts_at)}
                      {row.duration_minutes ? ` · ${row.duration_minutes} min` : ""}
                      {row.location ? ` · ${row.location}` : ""}
                      {row.department ? ` · ${row.department}` : ""}
                    </span>
                    {row.run_of_show_notes ? <span>{row.run_of_show_notes}</span> : null}
                  </div>
                  <form action={deleteRunOfShowItemAction}>
                    <input name="projectId" type="hidden" value={typedProject.id} />
                    <input name="id" type="hidden" value={row.id} />
                    <button className="button danger" type="submit">
                      Delete
                    </button>
                  </form>
                </div>
              ))
            ) : (
              <p className="muted">No run-of-show rows yet.</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
