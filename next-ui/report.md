### Visual review (ui): 1 findings, 0 new

2026-12-02 04:50 UTC, screenshots of https://github.com/ddsabag/vehicle-app/actions/runs/46808617212. Report only: nothing here fails a run.

Shots: 384; kept their verdict (unchanged): 0; first look now: 300; second look now: 1; waiting for a first look: 84; waiting for a second look: 0; with first-look points under the bar only (not sent on): 111; points the second look rejected: 1; typos dropped as misreadings (a word the app's text does not have): 33; requests without an answer: 0.
This month: 300 of 4000 first looks and 1 of 400 second looks.

| kind | severity | shot | what |
|---|---|---|---|
| layout | medium | `screen-cars-table-390-light` part 1 | the cars table card, between the card's top edge and the divider line above the : The white card has an empty band of about 90px above the divider line and the table header (רכב, טסט, ריקוב, טיפול אחרון). Nothing is in it, so a card title or toolbar looks like it failed to render. |

Points the second look rejected (listed while the review is report only, to measure what it misses):

| shot | the first look's point | why it was rejected |
|---|---|---|
| `buy-km-low-overview-390-dark` | The toast message 'נשמר ברכבים שלי, בסינון לקנייה' is drawn over the next record row, hiding the start of its label ('עלה לכבי...' is cut off) and the start of | The toast is a transient floating message, which is drawn over scrolling content by design. Content hidden under it is not a defect. |
