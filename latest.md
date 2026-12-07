### Exploratory walk 2026-12-07: 5 notes, 0 high

[run](https://github.com/ddsabag/vehicle-app/actions/runs/47748654416). Report only: Claude Sonnet used the page on next like a person, with the example plates and nothing leaving the machine. Notes are its own judgement, not checked yet.

#### buyer: 30 steps, 2 notes

> I checked plates 1234567, 4444444 and 1111111, bad input (3 digits, letters), the tabs, and compare. Two things to note: a green "0 of 8" safety badge that reads as good when it likely means no data, and a "5 to 8 digits" message that doesn't say letters are not allowed. I did not open every tab of 1234567, only the overview and the buying tab.

| severity | kind | where | what | screen |
|---|---|---|---|---|
| medium | data | 4444444, מפרט tab, בטיחות card | A 2023 Mercedes shows a green badge "0 מתוך 8" and "רמת אבזור בטיחותי 0 מתוך 8". A green badge for the lowest level reads as good, and 0 is probably "no data", which the screen presents as fact. The explanation also says level 0 means "not stated", so a buyer reads it wrongly. | [shot](2026-12-07/buyer-2.png) |
| low | confusing | Home, plate input | Typing "abc1111" (7 characters, letters) shows "must contain 5 to 8 digits", which doesn't say that letters aren't allowed. The input also accepts the letters. | [shot](2026-12-07/buyer-1.png) |

#### owner: 39 steps, 2 notes

> I walked through my cars, the file for car 4444444, nickname, the actions menu, settings, alerts, and remove and re-add. I noted two problems: a long nickname is clipped mid-word with no ellipsis, and the fuel price inputs are dim in dark mode. I did not get to the "add a service" step.

| severity | kind | where | what | screen |
|---|---|---|---|---|
| medium | cut_text | File header, nickname line | A long nickname is cut mid-word on one line ("האוטו הכחול של סבא משה מ") with no ellipsis and no wrap. The input also appears to cut the text silently, with no max-length hint. | [shot](2026-12-07/owner-1.png) |
| low | contrast | Settings, fuel prices inputs (7.61, 11.21) | In dark mode the price values are dim grey on a dark field. They look disabled and are hard to read, though they can be edited. | [shot](2026-12-07/owner-2.png) |

#### visitor: 22 steps, 1 notes

> I checked the home page, the 4444444 result and the settings dialog, and opened the FAQ, which worked. The privacy and terms links did nothing visible, and I noted that. I did not get to the tools, compare or the app-download path in detail.

| severity | kind | where | what | screen |
|---|---|---|---|---|
| medium | broken | Settings dialog, links: מדיניות פרטיות / תנאי שימוש | Tapping the privacy and terms links in settings (opened from the 4444444 result page) gave no visible change. The dialog stayed, with no page, new view or message. The links may open a new tab, but nothing shows that. | [shot](2026-12-07/visitor-1.png) |
