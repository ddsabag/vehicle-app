### Visual review (app): 5 findings, 0 new

2026-12-05 09:52 UTC, screenshots of https://github.com/ddsabag/vehicle-app/actions/runs/47505823253. Report only: nothing here fails a run.

Shots: 77; kept their verdict (unchanged): 65; first look now: 12; second look now: 0; waiting for a first look: 0; waiting for a second look: 0; with first-look points under the bar only (not sent on): 26; points the second look rejected: 0; typos dropped as misreadings (a word the app's text does not have): 2; requests without an answer: 0.
This month: 243 of 4000 first looks and 11 of 400 second looks.

| kind | severity | shot | what |
|---|---|---|---|
| cut_text | medium | `api35/360-f130__light__cars__tour-cars` part 1 | the table's column header row, the left-most column header at the left edge of t: The header of the last column, presumably 'טיפול אחרון', is squeezed into a narrow column and wraps into two lines. Only 'טיפ' and 'אחו' are visible, so both words are cut and the header cannot be read in full. |
| layout | medium | `api31/360-f130__light__car__check-check` part 1 | the top bar, labels under the star and share icons: The two labels "שיתוף" and "נשמר" sit directly next to each other with no gap and read as one word "שיתוףנשמר". They are two separate controls whose labels have merged, so it is unclear which label belongs to which icon. |
| layout | medium | `api31/360-f130__light__cars__tour-cars` part 1 | table header row in the white card, leftmost column header: The leftmost column header reads "טיפ" over "אחו", two fragments split across two lines and sitting against the left edge of the card, so the word is not shown whole. The squeezed column is the likely cause. The header looks like it should  |
| overlap | medium | `api31/411-f200__light__car__check-check` part 1 | top action row, left of the plate, under the star and share icons: The labels "שמירה" and "שיתוף" are printed on top of each other, so the letters merge into an unreadable smudge. |
| layout | low | `api31/360-f130__light__cars__tour-cars` part 1 | top of the white table card, above the divider line: A large empty area at the top of the card, above the divider and column headers, where a title or content would be expected. |
