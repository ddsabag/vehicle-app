### Visual review (app): 6 findings, 2 new

2026-12-07 20:26 UTC, screenshots of https://github.com/ddsabag/vehicle-app/actions/runs/47909363285. Report only: nothing here fails a run.

Shots: 78; kept their verdict (unchanged): 0; first look now: 78; second look now: 4; waiting for a first look: 0; waiting for a second look: 0; with first-look points under the bar only (not sent on): 29; points the second look rejected: 0; typos dropped as misreadings (a word the app's text does not have): 4; requests without an answer: 0.
This month: 155 of 4000 first looks and 8 of 400 second looks.

| kind | severity | shot | what |
|---|---|---|---|
| **new** layout | low | `api31/360-f130__light__cars__tour-cars` part 1 | the top of the white table card, above the divider line and the column headers: A large empty area sits at the top of the card, between the card's top edge and the divider line, where a title or content should be. |
| **new** layout | low | `api35/360-f130__light__cars__tour-cars` part 1 | the top of the white table card, above the divider line: A large empty area sits at the top of the white card, above the divider line and before the column headers, where a heading or content would be expected. |
| cut_text | medium | `api31/360-f130__light__cars__tour-cars` part 1 | the leftmost column header of the car table, left of the 'ריקול' header: The last column header is squeezed against the left edge of the card and shows only 'טיפ' and 'אחו'. It looks like a longer word such as 'טיפול' or 'אחזקה' was cut off, so the header cannot be read in full. |
| cut_text | medium | `api35/360-f130__light__cars__tour-cars` part 1 | the leftmost column header of the cars table, at the left edge of the white card: The header is wrapped onto two lines and cut to 'טיפ' and 'אחו', so 'טיפול אחרון' cannot be read in full. The cells under it show only a dash. |
| overlap | medium | `api31/411-f200__light__car__check-check` part 1 | top bar, left of the plate, under the star and share icons: The labels "שיתוף" and "שמירה" under the star and share icons are drawn on top of each other, so the letters are garbled and neither word reads cleanly. |
| layout | low | `api31/360-f130__light__car__check-check` part 1 | top app bar, under the star and share icons at the top left: The labels 'נשמר' and 'שיתוף' under the star and share icons sit side by side with no gap, so they read as one word 'שיתוףנשמר'. The two buttons' labels visually run together. They do not overlap as drawn text, so it is a spacing and layout |
