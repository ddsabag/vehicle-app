### Visual review (app): 4 findings, 0 new

2026-12-11 17:13 UTC, screenshots of https://github.com/ddsabag/vehicle-app/actions/runs/48832421226. Report only: nothing here fails a run.

Shots: 77; kept their verdict (unchanged): 56; first look now: 21; second look now: 1; waiting for a first look: 0; waiting for a second look: 0; with first-look points under the bar only (not sent on): 21; points the second look rejected: 2; typos dropped as misreadings (a word the app's text does not have): 3; requests without an answer: 0.
This month: 471 of 4000 first looks and 25 of 400 second looks.

| kind | severity | shot | what |
|---|---|---|---|
| overlap | high | `api31/411-f200__light__car__check-check` part 1 | top action bar, below the star and share icons at the left: The labels under the star and share icons are drawn over each other, so the words (שמירה and שיתוף) merge into an unreadable jumble. |
| cut_text | medium | `api35/360-f130__light__cars__tour-cars` part 1 | table header row of the car list card, leftmost column (the last column on the l: The leftmost column header is clipped at the card's left edge and shows only the fragments "טיפ" and "אחו". The column's values show only a dash at the edge. The table does not fit the card width at 130% font size. |
| layout | medium | `api31/360-f130__light__car__check-check` part 1 | the top header, under the star and share icons: The labels "שיתוף" and "נשמר" sit side by side with no gap and read as one word, "שיתוףנשמר". They are also misaligned with the icons above them. |
| layout | low | `api31/360-f130__light__cars__tour-cars` part 1 | top of the white car list card, above the divider line and the table header: A large empty area at the top of the card, above the divider and column headers, where nothing is shown (possibly a missing title or toolbar). |

Points the second look rejected (listed while the review is report only, to measure what it misses):

| shot | the first look's point | why it was rejected |
|---|---|---|
| `api31/360-f130__light__cars__tour-cars` | The last column header wraps onto two lines but is clipped by the card's left edge, so the second letters of each line are hidden (it reads as an incomplete 'טי | The letters are not drawn partly; the words are shortened to 'טיפ' and 'אחו' and sit fully inside the card. This could be a wrong or truncated label (typo), but it is not clipping by the edge, so it i |
| `api31/411-extra__keyboard` | The typed plate number is shown in a faded yellow-on-yellow colour that is hard to read against the yellow plate background, so the digits have low contrast. | The plate input is empty and shows the placeholder, which is dimmer on purpose. The digits are fully visible and readable, so this is not a defect. |
