### Visual review (app): 4 findings, 1 new

2026-12-02 04:23 UTC, screenshots of https://github.com/ddsabag/vehicle-app/actions/runs/46808617217. Report only: nothing here fails a run.

Shots: 77; kept their verdict (unchanged): 0; first look now: 77; second look now: 4; waiting for a first look: 0; waiting for a second look: 0; with first-look points under the bar only (not sent on): 22; points the second look rejected: 1; typos dropped as misreadings (a word the app's text does not have): 4; requests without an answer: 0.
This month: 77 of 4000 first looks and 4 of 400 second looks.

| kind | severity | shot | what |
|---|---|---|---|
| **new** layout | low | `api31/360-f130__light__car__check-check` part 1 | top bar, under the star and share icons: The labels "נשמר" and "שיתוף" sit side by side with no gap and read as one word "שיתוףנשמר". They are jammed together under the icons. |
| overlap | high | `api31/411-f200__light__car__check-check` part 1 | top app bar, under the star and share icons, left of the plate: The labels under the star and share icons overlap each other. The blue text 'שיתוף' is drawn over another label (likely 'שמירה'), leaving a jumbled, unreadable mix of letters. |
| cut_text | medium | `api31/360-f130__light__cars__tour-cars` part 1 | the table header row, leftmost column in the white card: The last column header is split over two lines as "טיפ" and "אחו". The word is not whole and is cut at the left edge of the card, so it does not read as a full word (probably "טיפול" or "טיפ אחר"). |
| cut_text | medium | `api35/360-f130__light__cars__tour-cars` part 1 | the table header of the car list card, the leftmost column at the card's left ed: The last column header is squeezed into a narrow column and shows 'טיפ' over 'אחו'. The word 'אחו' is not a full word and the header looks like 'טיפ אחרון' cut off. The column's content is only a dash. |

Points the second look rejected (listed while the review is report only, to measure what it misses):

| shot | the first look's point | why it was rejected |
|---|---|---|
| `api31/411-f200__light__car__check-check` | The top action row is cramped: the menu/overflow icon and the star and share icons sit against the status bar, and the label text beneath them is clipped and hi | The icons (star, share, '...') are fully drawn and not cut off. The label problem is overlap, which is already covered by claim 1. The label text is not cut off by an edge. |
