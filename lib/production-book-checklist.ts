/** What a stage manager should do next, derived only from records the Book workspace already loads. */
export type BookChecklistInput = {
  acceptedPeople: number;
  hasOverview: boolean;
  hasContactEmail: boolean;
  publishedEvents: number;
  draftEvents: number;
  publishedEventsWithoutCalls: number;
  activeAccessLinks: number;
  participantsWithoutConfirmedName: number;
  groupsWithoutAudience: string[];
};

export type BookChecklistItem = {
  id: string;
  done: boolean;
  title: string;
  detail: string;
  /** Path segment under the Book: "" (overview), "manage/calls", "operations", or an absolute "/projects/…" suffix handled by the caller. */
  to: "roles" | "settings" | "operations" | "calls" | "access" | "face-sheet";
  action: string;
};

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function bookChecklist(input: BookChecklistInput): BookChecklistItem[] {
  const items: BookChecklistItem[] = [
    input.acceptedPeople > 0
      ? { id: "people", done: true, title: "People are on the roster", detail: `${plural(input.acceptedPeople, "person", "people")} accepted a role.`, to: "roles", action: "Review roles" }
      : { id: "people", done: false, title: "Add people to roles", detail: "The Book fills itself from accepted roles. Nobody will see anything until someone accepts a role.", to: "roles", action: "Open roles" },
    input.hasOverview && input.hasContactEmail
      ? { id: "overview", done: true, title: "Welcome message and contact are set", detail: "Participants see these on their home screen.", to: "settings", action: "Edit" }
      : { id: "overview", done: false, title: "Write a short welcome and add a contact email", detail: "Participants see this first, and the contact is who they email when they’re running late.", to: "settings", action: "Open settings" },
    input.publishedEvents > 0
      ? { id: "events", done: true, title: "Schedule is published", detail: `${plural(input.publishedEvents, "event")} visible to participants.${input.draftEvents ? ` ${plural(input.draftEvents, "event")} still in draft.` : ""}`, to: "operations", action: "Open schedule" }
      : { id: "events", done: false, title: "Publish your first rehearsal", detail: input.draftEvents
        ? `${plural(input.draftEvents, "event")} ${input.draftEvents === 1 ? "is" : "are"} saved as drafts. Drafts are never shown to anyone.`
        : "Create an event, then publish it. Drafts are never shown to anyone.", to: "operations", action: "Open schedule" },
  ];
  if (input.publishedEvents > 0) {
    items.push(input.publishedEventsWithoutCalls === 0
      ? { id: "calls", done: true, title: "Every published event has a report time", detail: "Participants will see exactly when they’re called.", to: "calls", action: "Review calls" }
      : { id: "calls", done: false, title: `Add report times to ${plural(input.publishedEventsWithoutCalls, "event")}`, detail: "Without a report time, people can see the event but not when they’re called.", to: "calls", action: "Add report times" });
  }
  items.push(
    input.groupsWithoutAudience.length === 0
      ? { id: "audiences", done: true, title: "Every production group has an audience", detail: "You can aim updates and resources at any group.", to: "access", action: "Review access" }
      : { id: "audiences", done: false, title: `Add an audience for ${input.groupsWithoutAudience.join(", ")}`, detail: "People in these groups only see General Production content until you do.", to: "access", action: "Review access" },
    input.participantsWithoutConfirmedName === 0
      ? { id: "names", done: true, title: "Everyone’s production name is confirmed", detail: "Names on the face sheet and rosters are the ones people chose.", to: "face-sheet", action: "Open face sheet" }
      : { id: "names", done: false, title: `${plural(input.participantsWithoutConfirmedName, "person", "people")} still ${input.participantsWithoutConfirmedName === 1 ? "needs" : "need"} to confirm a production name`, detail: "Until they do, they show as “Name pending” on the face sheet. You can enter a name for them if you need to.", to: "face-sheet", action: "Review names" },
    input.activeAccessLinks > 0
      ? { id: "share", done: true, title: "The Book has been shared", detail: `${plural(input.activeAccessLinks, "active link")} in use.`, to: "access", action: "Manage access" }
      : { id: "share", done: false, title: "Share the Book with the company", detail: "Send each group its address, or create personal links. Nobody can open the Book until you do.", to: "access", action: "Share access" },
  );
  return items;
}
