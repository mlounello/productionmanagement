/**
 * Plain-language help for the Production Book. One source for the in-app help panels and the written how-to guide
 * (docs/production-book-redesign/HOW-TO.md is generated from this file by scripts/build-production-book-howto.mjs).
 * Keep control names exactly as they appear on screen.
 */
export type BookHelpPanel = { title: string; points: string[] };
export type BookGuide = { id: string; title: string; who: string; summary: string; steps: string[]; good_to_know?: string[] };

/** Short "how this page works" panels, keyed by the staff page they belong to. */
export const bookPageHelp: Record<string, BookHelpPanel> = {
  home: { title: "New here? How the Production Book works", points: [
    "The Book is what your cast and crew open on their phones. It shows only what you’ve published, and only to the people you choose.",
    "It fills itself in from your project: people come from accepted roles, and events come from the schedule. You don’t type anyone in twice.",
    "Work down the checklist below. Each item tells you why it matters and takes you to the right place.",
    "Anything saved as a draft stays hidden from everyone until you publish it.",
  ] },
  calls: { title: "How events and report times work", points: [
    "An event is a rehearsal, meeting, tech or performance. Open one to publish it and give people their report times.",
    "A report time is when someone must arrive. One event can have different report times for different groups or people.",
    "A release time is optional. Use it to tell people when they’re free to go.",
    "Draft events are invisible to participants. Publish when you’re happy. If plans change, set it to Canceled rather than deleting, so people see that it’s off.",
    "Call sheets below bundle a day’s schedule into one page you can publish.",
  ] },
  updates: { title: "How updates and acknowledgments work", points: [
    "An update is an announcement on the Book’s Updates page. Choose who sees it, then publish.",
    "Leave the audience empty to show it to everyone with the Book. Pick groups to keep it private to them.",
    "Use an acknowledgment when you need proof people read something. Each person gets their own ‘I’ve read this’ button.",
    "Publishing never sends an email by itself. Emails are a separate, deliberate step.",
  ] },
  resources: { title: "How resources work", points: [
    "Resources are links to things that live elsewhere: a Google Drive folder, a script PDF, a form.",
    "Choose who sees each one. Leave the audience empty to share it with everyone with the Book.",
    "ProdMind only links to the file. Who can open it is controlled in Google Drive, so check the sharing settings there too.",
    "Anything marked Staff only stays off participants’ screens.",
  ] },
  access: { title: "How access works", points: [
    "An audience is a group of people who should see the same things, like Cast or Stage Management. Audiences follow your production groups automatically.",
    "Someone sees what’s meant for every audience they belong to, once, without duplicates. People with two roles get both.",
    "Group addresses are one link per group that you can post anywhere. Each person who opens one still has to be signed in or request their own private link by email.",
    "Private links open one person’s Book. Treat them like passwords; revoke one if it’s forwarded.",
    "Use Preview to see exactly what a group or person sees. It’s read-only and sends nothing.",
  ] },
  "face-sheet": { title: "How the face sheet works", points: [
    "The face sheet lists accepted cast and crew by production group, with the name each person chose to show.",
    "People confirm their own production name from their personal link. If someone can’t, you can enter it for them.",
    "Contact details stay hidden unless a person agrees to share them.",
  ] },
  reports: { title: "How reports work", points: [
    "Reports are staff-only records of what happened at a rehearsal or performance. Participants never see them.",
    "Save as a draft while you’re writing. Publishing makes it the official record; later changes become a new revision.",
    "To tell the company something from a report, share a short reviewed summary. The full report stays private.",
  ] },
  settings: { title: "How Book settings work", points: [
    "The overview and venue details appear on every participant’s home screen. Keep them short.",
    "The contact email is who people write to when they’re running late or can’t attend.",
    "Participant sections switch parts of the Book on or off. Switching one off only hides it. Nothing is deleted, and switching it back on restores everything.",
    "A section only shows to participants when it has something in it.",
  ] },
  activity: { title: "How the activity log works", points: [
    "This is a private record of important changes to the Book, with who made them and when.",
    "It shows what changed, not the private text of reports or reasons.",
  ] },
};

export const bookGuides: BookGuide[] = [
  { id: "set-up", title: "Set up a Production Book", who: "Stage managers", summary: "Get from an empty Book to one your company can open.", steps: [
    "Open your production and choose Production Book. New productions have one ready; if you see Activate Production Book, press Activate for this production.",
    "Look at the checklist on the Overview page. It lists what’s left to do and why.",
    "Assign people to roles in Roles & Assignments. People appear in the Book once they accept their role.",
    "Open Book settings, write a short welcome, add a contact email, and press Save settings.",
    "Open Schedule & operations, add your first rehearsal, and publish it (see ‘Create a rehearsal schedule’).",
    "Open Participant access and share each group’s address, or create personal links (see ‘Access the Book as a participant’).",
    "Use Preview the Book to check what your company will see before you share anything.",
  ], good_to_know: ["Nothing is visible to participants until you publish it and share access.", "You can change any of this later; nothing is permanent."] },
  { id: "modules", title: "Turn sections on and off", who: "Stage managers", summary: "Choose which parts of the Book participants can use.", steps: [
    "Open Book settings.",
    "Find Participant modules.",
    "Tick the sections you want people to have: About the production, Company face sheet, Resources, Schedule and My Calls, Updates, Call Sheets.",
    "Press Save participant modules.",
  ], good_to_know: ["Unticking only hides a section. Nothing is deleted. Tick it again and everything returns.", "A ticked section still stays out of the menu until it has something in it.", "If your team prefers Google Drive for something, add the Drive link under Resources and untick the section you don’t use."] },
  { id: "audiences", title: "Choose who sees what, and who can edit", who: "Stage managers and administrators", summary: "Set audiences and give other staff the right level of access.", steps: [
    "Open Participant access. If a production group has roles but no audience, a notice offers to add it. Press Add this audience.",
    "To change an audience, press Manage audiences. This opens Schedule & operations → Settings → Audience configuration.",
    "There you can rename an audience, choose which production groups or departments it includes, and add individuals to it.",
    "To let another staff member help, open Schedule & operations → Settings → Staff access, choose the person, choose what they may do, and save.",
    "When you publish an update, event or resource, choose its audience. Empty means everyone with the Book.",
  ], good_to_know: ["Groups follow your project’s roles. Add a Band role and the Band group is ready for an audience.", "Someone in two groups sees both groups’ content once, never twice.", "Being in a group never lets someone edit. Editing is granted separately under Staff access."] },
  { id: "schedule", title: "Create a rehearsal schedule", who: "Stage managers", summary: "Build events and publish them with report times.", steps: [
    "Open Schedule & operations, on the Schedule tab.",
    "Your rehearsals, tech, dress and show dates from Schedule & Conflicts already appear under “From your production schedule”. Press Add calls on a day to choose who is called.",
    "For something that isn’t in your production schedule (a fitting, a guest visit), use Add a one-off event and enter the title, date, times and location.",
    "Open Calls & sheets and open the event.",
    "Add report times: choose who they’re for (everyone, a group, a department, or individuals), set the time, and press Add call time.",
    "Set the event’s publication to Published and press Save event publication. Until then it’s a draft nobody can see.",
  ], good_to_know: ["Times use your production’s time zone, shown above the form.", "To call something off, set it to Canceled. People will see that it’s off."] },
  { id: "conflicts", title: "Review participant conflicts", who: "Stage managers", summary: "Check who can’t make a rehearsal before you publish it.", steps: [
    "Planning a time? Open Company Availability (linked from the Schedule tab) for a calendar of who reported being unavailable, by day, call or person.",
    "Open Schedule & operations, on the Schedule tab.",
    "Open an event and press Review calls and conflicts.",
    "Read the Call review. It shows people who reported they’re unavailable and people who are called to overlapping events.",
    "Adjust the time or the people called, then review again.",
    "Publish when you’re comfortable. If anyone called has a reported conflict, you’ll be asked to tick “I have reviewed any reported conflicts” first. You can always proceed after that.",
  ], good_to_know: ["Private reasons people gave for being unavailable are not shown.", "Review only covers people with saved calls in this production."] },
  { id: "call-sheets", title: "Create and share a daily call sheet", who: "Stage managers", summary: "Bundle a day’s schedule and notes into one page.", steps: [
    "Publish the day’s events and give them report times first.",
    "Open Calls & sheets, find Daily call sheets, and open Create a call sheet.",
    "Choose the date, add a title and any day-specific notes, and choose the audiences, resources and announcements to include.",
    "Leave Save as on Draft and press Save call sheet.",
    "Open the draft from the list, review it, set Save as to Published, and save. Participants can then open it under Call Sheets in their Book.",
    "To email people, open Schedule & operations → Notices, choose the call sheet, review the recipient list, and send.",
  ], good_to_know: ["A published call sheet is a snapshot of the schedule at that moment and can’t be edited. If plans change, create a new call sheet for that date.", "Publishing a call sheet does not email anyone. Emailing is its own step, and only works when email updates are switched on in Settings."] },
  { id: "drive", title: "Add Google Drive folders and other links", who: "Stage managers", summary: "Point your company at documents that live outside ProdMind.", steps: [
    "Open Resources.",
    "Enter a name, paste the link, add a short description, and choose a category.",
    "Choose who should see it, or leave the audience empty for everyone.",
    "Save. It appears under Resources in the participant Book, marked as opening another site.",
  ], good_to_know: ["Link to a Drive folder instead of single files so new documents appear without changes here.", "ProdMind does not control Drive permissions. Check sharing in Drive so the right people can open the link."] },
  { id: "reports", title: "Manage reports and attendance", who: "Stage managers", summary: "Record what happened and who was there.", steps: [
    "For attendance, open Schedule & operations → Attendance, choose the event, and mark each person: Present, Late, Excused absence, Unexcused absence, Conflict, or Released early. People with a reported conflict are flagged by their name. It works on a phone.",
    "For a report, open Reports and choose Rehearsal or Performance report.",
    "Fill in the form. Attendance you recorded can be copied in. Save as a draft as often as you like.",
    "Publish to make it the official record. Later changes become a new revision.",
    "To tell the company something from it, share a short summary. The full report stays staff-only.",
  ], good_to_know: ["If your team keeps reports in Google Drive, switch these forms off in Reports and add the Drive folder under Resources instead. You don’t need both."] },
  { id: "preview", title: "Preview the Book as a participant", who: "Stage managers and administrators", summary: "See what a group or person sees, without belonging to it.", steps: [
    "Open Participant access.",
    "Press Preview as anyone with the General link, or choose a group or person and press Preview as…",
    "Use the View as menu at the top to switch between groups and people.",
    "Press Exit preview when you’re done.",
  ], good_to_know: ["Preview is read-only. Nothing is saved, no one is notified, and you aren’t pretending to be anyone.", "You can open a group’s address while signed in as staff; it offers the same preview."] },
  { id: "participant", title: "Access the Book as a participant", who: "Cast, crew, faculty", summary: "Open your Book on your phone and find your next call.", steps: [
    "Open the link or group address your stage manager sent.",
    "The first time, it may ask for the email you used to accept your role. We’ll send your personal link, and this device will remember you after you open it.",
    "Your next call is the first thing you see. Open My Calls for all of them.",
    "Save the page to your home screen so it’s one tap next time.",
    "Under Updates, press ‘I’ve read this’ when asked to acknowledge something.",
  ], good_to_know: ["Your personal link is private. Don’t forward it.", "Links expire. If yours stops working, request a new one from the group address with your email.", "A remembered device skips the email step for about four months. Press ‘Forget this device’ at the bottom of your Book on a shared computer."] },
  { id: "calendar", title: "Add production events to your personal calendar", who: "Cast and crew", summary: "Keep your schedule in the calendar app you already use.", steps: [
    "Open your Book and go to Schedule.",
    "To add one event, press Add this event.",
    "To follow everything, press Calendar feed and copy the address into your calendar app as a subscription (‘Add calendar from URL’).",
    "Check your calendar app for the events.",
  ], good_to_know: ["Your calendar app decides how often it refreshes, so changes can take hours to show. Check the Book for the latest.", "Your feed is private to you. Don’t share it. Ask your stage manager to revoke it if it’s shared."] },
];
