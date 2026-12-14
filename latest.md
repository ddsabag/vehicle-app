### Exploratory walk 2026-12-14: 5 notes, 0 high

[run](https://github.com/ddsabag/vehicle-app/actions/runs/49211669516). Report only: Claude Sonnet used the page on next like a person, with the example plates and nothing leaving the machine. Notes are its own judgement, not checked yet.

#### buyer: 27 steps, 1 notes

> I checked both plates, the overview, buy and spec tabs, the compare screen, the my-cars tab, and the bad inputs (dashes and spaces, letters, too few digits, a missing plate). Everything worked except one low-severity item: the green "0 מתוך 8" safety badge reads as good when it means no safety data was listed.

| severity | kind | where | what | screen |
|---|---|---|---|---|
| low | confusing | מפרט tab, בטיחות badge | The safety badge "0 מתוך 8" is green, as if it were good. The text says 0 means no safety details were listed, so the green colour is misleading for a buyer. | [shot](2026-12-14/buyer-1.png) |

#### owner: 47 steps, 2 notes

> I walked through nickname, opening a car file, adding a service, alerts, settings, and removing and re-adding a car. Most of it worked. I noted a "תצוגה פשוטה" switch whose state is ambiguous, and a nickname that was lost, without warning, when I removed a car and saved it again.

| severity | kind | where | what | screen |
|---|---|---|---|---|
| medium | contrast | Settings sheet, "תצוגה פשוטה" switch | The switch has a grey track, but its knob sits at the end (left). OFF should have the knob at the start (right), and ON should be blue. The state is ambiguous in dark mode. | [shot](2026-12-14/owner-1.png) |
| low | confusing | הרכבים שלי table, car 44-444-44 | I removed the car with no confirmation and saved it again. The nickname "עבודה" was gone, and the row shows the long model name, which wraps over 5 narrow lines. Nothing warned me that the nickname would be lost. | [shot](2026-12-14/owner-2.png) |

#### visitor: 33 steps, 2 notes

> I checked 4444444, the settings and FAQ, the compare picker, the terms page and the buy tab. I noted two problems: unclear switch states in settings, and an over-reassuring "no block found" for ownership transfer when the data is incomplete. I did not open the tools page, the about page or the privacy page, and I found no clear way to get the app beyond the Google Play button. Taps on the privacy…

| severity | kind | where | what | screen |
|---|---|---|---|---|
| medium | confusing | הגדרות: מתג "שיתוף נתוני שימוש אנונימיים" ו"תצוגה פשוטה" | The switches show a grey track with the knob on the left (the end), and the checkbox reads "on". That looks neither clearly ON (blue) nor OFF (knob at the start), so the state is unclear. | [shot](2026-12-14/visitor-1.png) |
| medium | data | קנייה tab, ליווי קנייה, "אפשר להעביר בעלות?" | The text above says "not all data loaded, so no flag summary". Right below it a card says "no block found" with a reassuring answer about transferring ownership. That claims more than the page knows. | [shot](2026-12-14/visitor-2.png) |
