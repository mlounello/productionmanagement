# Production Book — owner test guide

Use the **branch preview** (Vercel → Deployments → the newest one built from `experimental/production-book-redesign`, address starts `productionmanagement-git-expe-…`). It uses your real data, so read the "Careful" notes. Role acceptance keeps running on the live app and is not part of this branch.

## Part 1 — Safe, read-only (do these first)
| # | Do this | You should see |
|---|---|---|
| 1 | Open your project → Production Book | Setup checklist, grouped tabs, "Active" status |
| 2 | Participant access → **Preview as Cast** | Yellow read-only banner; the Book as cast sees it. Use "View as" to switch groups or one person. **Exit preview** returns |
| 3 | Open **How-to guides** and a few **?** hints | 11 guides; short plain explanations |
| 4 | Schedule & operations → Schedule | Calendar opens on your next date; outlined days from your Production Schedule; legend for green / gold / red / gray |
| 5 | Click an outlined day | Side panel with "Who is called?" checkboxes and live conflict warning |
| 6 | Company Availability | Same cast and answers as the calendar colors |

## Part 2 — Changes real data (do deliberately)
| # | Do this | Notes |
|---|---|---|
| 7 | Click a day → tick groups → **Add call**. Reopen the day | Creates one **draft** event plus calls. Hidden from participants until you publish |
| 8 | Reopen the day → change a call's times → Save; then **Remove this call** | Edit and delete both work |
| 9 | Try ending a call before it starts | Clear error, nothing saved |
| 10 | Add a call for a person with a reported conflict | Warning lists them but never blocks |
| 11 | Publish a draft with conflicts | Asks you to tick "I have reviewed any reported conflicts" |
| 12 | Attendance tab on a draft event: mark someone **Conflict** | Saves (the attendance migration is applied) |
| 13 | After publishing and changing an event, open Book Overview | Red **"not sent yet"** banner (needs email updates on in Book settings) |
| 14 | Book settings → Participant modules: view only | Four choices. **Don't save** unless you want participants to see the change |

| 14a | Click a day with an event that is still a draft → **Publish this day** | Asks you to tick the conflicts box if needed. The day then shows in Preview as Cast |
| 14b | Click an empty day, or press **Add a one-off event** | The one-off form opens. Tick **All-day event** for deadlines like "Lighting plans due" |
| 14c | One-off form: pick a rehearsal day and tick Cast | The Conflict check box lists people who reported a conflict that date |
| 14d | Settings → **Who can edit each section**: add, then remove a test editor | Saves each time. Project managers always keep access |
| 14e | Add an announcement, resource or call sheet with **no** audience, then Preview as Cast | It does **not** appear until an audience is assigned |
| 14f | Book settings → New audience: tick role groups and departments from the lists | No typing needed. Address ending can stay blank |
| 14g | Preview as Crew, open Face sheet | Everyone with a confirmed name appears, not only Crew |

## Part 3 — What a cast member experiences
| # | Do this | You should see |
|---|---|---|
| 15 | Open a personal link on your phone | Next call first. Prompt: "Remember this device?" |
| 16 | Choose **Remember this device**, close the tab, open the group address | Goes straight to your Book, no email |
| 17 | Press **Forget this device**, open the group address | Asks for email again |
| 18 | Revoke that person's link in Participant access, then open the group address on the remembered device | Asks for email (revocation ends the shortcut) |
| 19 | Calendar feed (Schedule page) | Only that person's calls |

## Do not
- Don't send notices or publish call sheets unless you intend real participants to get them.
- Don't set `ENABLE_AUTO_CALL_SHEETS` anywhere.
- Don't touch audition or role-acceptance screens (nothing here changes them).

## Reporting a problem
Send a screenshot, the page address, and what you expected.
