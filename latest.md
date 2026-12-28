### Exploratory walk 2026-12-28: 4 notes, 0 high

[run](https://github.com/ddsabag/vehicle-app/actions/runs/52224713813). Report only: Claude Sonnet used the page on next like a person, with the example plates and nothing leaving the machine. Notes are its own judgement, not checked yet.

#### buyer: 21 steps, 1 notes

> I checked 1234567 (the overview, purchase and spec tabs) and 4444444, then tried short, lettered and non-existent plates, and went back and forth between screens. The only problem I noted was the green "0 מתוך 8" safety badge, which reads as a good result when it probably means no data. I did not test the compare flow, the recalls tab, the alerts screen or the other pages.

| severity | kind | where | what | screen |
|---|---|---|---|---|
| medium | data | מפרט tab, בטיחות badge | Safety shows a green "0 מתוך 8" badge. It reads as a good result, or as a car with no safety features, when it probably means no data. Green is the wrong colour for it. | [shot](2026-12-28/buyer-1.png) |

#### owner: 46 steps, 2 notes

> I nicknamed a car, added a service, checked alerts and settings, and removed and re-added the car. Those flows worked, and the service entry and nickname survived the remove and re-add. I noted two problems: the "תצוגה פשוטה" switch looks off while it is on, and a long nickname is cut mid-word without warning. The settings screen offers no text-size option.

| severity | kind | where | what | screen |
|---|---|---|---|---|
| medium | contrast | Settings, "תצוגה פשוטה" switch | The switch is reported checked (on), but in dark mode it shows a grey track with the knob at the end. That looks OFF, not the blue ON. The fuel price values (7.61, 11.21) are also dim grey on dark and hard to read. | [shot](2026-12-28/owner-1.png) |
| low | undefined | Car file header, nickname | A long nickname is silently cut at 24 characters, in the middle of a word ("...ושל אשת"). The save message says "הכינוי נשמר" and does not mention the cut. The field gives no length limit up front. | [shot](2026-12-28/owner-2.png) |

#### visitor: 34 steps, 1 notes

> I checked the home page, the 4444444 report, the settings dialog, the FAQ, the privacy page, compare and the market page, and the app-download card (home and report) was easy to find. I noted one problem: the privacy and terms links in the settings dialog did nothing when tapped, though the privacy link in the footer opened its page. I did not open the terms page from the footer, the tools list, …

| severity | kind | where | what | screen |
|---|---|---|---|---|
| medium | broken | Settings dialog, links מדיניות פרטיות / תנאי שימוש | Tapping privacy policy and terms links in settings (desktop) showed no visible change: no page, no new view; the dialog just stayed. FAQ in the same list opens fine. | [shot](2026-12-28/visitor-1.png) |
