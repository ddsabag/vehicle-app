### Exploratory walk 2026-12-21: 8 notes, 0 high

[run](https://github.com/ddsabag/vehicle-app/actions/runs/50728631418). Report only: Claude Sonnet used the page on next like a person, with the example plates and nothing leaving the machine. Notes are its own judgement, not checked yet.

#### buyer: 24 steps, 1 notes

> I checked 1234567 (overview and the buying-guide tab), 4444444, the compare screen, and the bad plates "12ab" and 1111111. All of them behaved sensibly, with clear Hebrew messages. I noted one low-severity problem: the long Mercedes name is cut off with "..." in the compare header.

| severity | kind | where | what | screen |
|---|---|---|---|---|
| low | cut_text | השוואת רכבים, כותרת עמודת הרכב השני | השם "מרצדס-בנץ GLE 450 COUPE AMG LINE PREMIUM PLUS" נחתך ב-"..." אחרי שתי שורות, ואי אפשר לראות את הדגם המלא (למשל PREMIUM PLUS) כשמשווים. | [shot](2026-12-21/buyer-1.png) |

#### owner: 46 steps, 5 notes

> I walked through the saved cars table, renaming a car, the alerts, settings, and removing and re-adding a car, all in dark mode. I noted six minor problems: a nickname cut silently, the search tab that doesn't go to the home screen, a confusing "do you already have a car?" card, dim price values, and a removal with no confirmation that also loses the nickname. I found no add-service or text-size …

| severity | kind | where | what | screen |
|---|---|---|---|---|
| medium | undefined | bottom bar, חיפוש tab | Tapping חיפוש from the alerts screen (and Back on the car file) leaves me on the last opened car's file, not the search home; the search tab is highlighted though the screen is a car file. It is hard to reach the home or settings. | [shot](2026-12-21/owner-2.png) |
| low | cut_text | car file, nickname after rename | A long nickname I typed was silently cut to "הרכב הקטן של סבתא מרחוב", with no ellipsis and no warning about a length limit. | [shot](2026-12-21/owner-1.png) |
| low | undefined | Home, card "יש לכם כבר רכב? פתחו לו תיק" | The card asks "Do you already have a car? Open a file" even though I have 8 saved cars with files, so it reads as wrong. | [shot](2026-12-21/owner-3.png) |
| low | undefined | Settings, fuel/electricity price fields (dark) | The values 7.61, 11.21, 0.64 are dim grey on a dark box, so they look disabled and are hard to read. It is unclear they are defaults and not my entries. | [shot](2026-12-21/owner-4.png) |
| low | undefined | Car file 12-345-67, remove and re-add | "Remove from my cars" acts at once with no confirmation or undo. After saving again, the nickname "רכב המשפחה" is gone, and nothing warned me about that. | [shot](2026-12-21/owner-5.png) |

#### visitor: 37 steps, 2 notes

> I checked 4444444, the settings dialog with its FAQ, compare, the buy tab, and the terms page, which opens fine. I noted two problems: the privacy and terms links in the settings dialog do nothing when tapped, and the buy tab shows a green "no transfer block found" box next to a warning that the data is incomplete. I did not get to the privacy page, the about page, or the tools list, and I found …

| severity | kind | where | what | screen |
|---|---|---|---|---|
| medium | broken | Settings dialog, links מדיניות פרטיות / תנאי שימוש | Tapping "תנאי שימוש" and "מדיניות פרטיות" in the settings dialog changes nothing on screen: no page, no new view. The FAQ row in the same list opens fine. | [shot](2026-12-21/visitor-1.png) |
| low | data | Buy tab, "ליווי קנייה" box | The text says "not all data loaded, so no risk flags," but right below it a green-style box says "אפשר להעביר בעלות? לא נמצא חסם". Together this reads as reassurance when the data is partial. | [shot](2026-12-21/visitor-2.png) |
