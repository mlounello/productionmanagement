# Link-sharing review

*Prepared on the experimental branch. Describes what exists today and what I recommend. Nothing here changes who can see private production data by default.*

## What exists today
| Link | What it opens | Who holds it |
|---|---|---|
| Personal link | One person's Book (only what their roles allow) | That person |
| Group / audience link | One group's Book (e.g. all of Cast) | Anyone who has the link |
| General link | The general Book | Anyone who has the link |
| Calendar feed | Calendar events only (`calendar.ics`) | A calendar app |

All of them are long random tokens. Only a hash is stored. Links can expire and can be revoked, and revocation takes effect on the next request. Participant pages tell search engines not to index them and send no referrer.

## Tradeoffs
- **Convenience:** nothing to sign in to. This is why students and faculty actually use it.
- **Forwarding:** a link works for whoever has it. A group link forwarded to a non-member shows that group's Book.
- **Leakage:** a link in a screenshot, shared chat, or an email forward carries access with it.
- **Identity:** a link proves possession of the link, not who someone is. Personal links limit the blast radius to one person.

## Recommendations
1. **Keep personal links as the default.** They already limit access to one person's view.
2. **Group and general links only for low-sensitivity material** (overview, public schedule, resources). Keep call sheets, contact details, and reports on personal or audience access.
3. **Give group links an expiry** and review them. The Participant access page now shows a "Link review" summary: how many links are active, never expire, are group-wide, or have gone unused for 30 days.
4. **Remember this device** (built on this branch) lets someone who has opened a personal link skip the email step for about four months without creating a password. It never issues access from a typed email.
5. **Revoke on roster changes.** Removing someone from a group already stops the remembered-device shortcut, because the roster is re-checked each time.

## Not recommended
- Unlisted links to private production data by default.
- Links that never expire for group-wide access.

## Open questions for the owner
- Should group-wide links require an expiry date by default (for example, the end of the run)?
- Should call sheets ever be reachable from a group-wide link, or only from personal links?
