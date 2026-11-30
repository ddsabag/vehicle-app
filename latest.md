### Exploratory walk 2026-11-30: 5 notes, 1 high

[run](https://github.com/ddsabag/vehicle-app/actions/runs/46352697954). Report only: Claude Sonnet used the page on next like a person, with the example plates and nothing leaving the machine. Notes are its own judgement, not checked yet.

#### buyer: 34 steps, 1 notes

> I checked both plates and their tabs, the comparison screen, the My Cars screen and the bad-plate cases (too few digits, letters, a plate that doesn't exist, dashes), and Back worked. I noted one problem: the green "0 מתוך 8" safety badge on the spec tab, which reads as good when it is the lowest score. A truncated long car name in the comparison header is minor, so I did not note it.

| severity | kind | where | what | screen |
|---|---|---|---|---|
| low | confusing | מפרט tab, בטיחות row badge | Badge "0 מתוך 8" is green, as if good, though 0 of 8 safety items is the lowest score (or unknown data). Reads as positive while it says the opposite. | [shot](2026-11-30/buyer-1.png) |

#### owner: 45 steps, 1 notes

> I walked through the nickname, the car file, adding a service, alerts, settings, and removing then re-adding a car, in dark mode. The one problem I noted: removing a car has no confirmation, and re-adding it loses the nickname while the service history stays.

| severity | kind | where | what | screen |
|---|---|---|---|---|
| low | confusing | פרטי רכב 4444444, עוד פעולות / כוכב שמירה | Removing the car from "my cars" happens at once, with no confirmation or undo. After adding it back the nickname "הרכב הישן של אבא" is gone, while the service I logged is still in the file. The user isn't told that the nickname is lost. | [shot](2026-11-30/owner-1.png) |

#### visitor: 37 steps, 3 notes

> I checked 4444444, the settings dialog, the FAQ, compare, the privacy footer page and the buy tab, and wrote three notes. I did not reach the about page, the tools pages or a "how to get the app" page beyond the Google Play button.

| severity | kind | where | what | screen |
|---|---|---|---|---|
| high | broken | Settings dialog, links "מדיניות פרטיות" and "תנאי שימוש" | I tapped the privacy policy link twice and the terms link once. Nothing opened, the screen didn't change, and I saw no new tab. The FAQ button in the same list does open. A first visitor can't read the privacy policy or the terms. | [shot](2026-11-30/visitor-2.png) |
| medium | contrast | Settings dialog, "תצוגה פשוטה" switch | The checkbox is "on", but the track is grey and the knob is at the left. That looks like neither the OFF nor the ON state, so a person can't tell whether simple view is on. | [shot](2026-11-30/visitor-1.png) |
| medium | data | Buy tab, "אפשר להעביר בעלות?" card | The card above it says "לא כל הנתונים נטענו, ולכן אין סיכום דגלים" (not all data loaded, so no flags summary). The transfer card still says "לא נמצא חסם" (no block found), and it is in neutral grey. That reads as a reassuring answer the app can't back up. | [shot](2026-11-30/visitor-3.png) |
