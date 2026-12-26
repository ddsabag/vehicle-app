### Visual review (app): 1 findings, 0 new

2026-12-26 07:47 UTC, screenshots of https://github.com/ddsabag/vehicle-app/actions/runs/51890750714. Report only: nothing here fails a run.

Shots: 78; kept their verdict (unchanged): 69; first look now: 9; second look now: 1; waiting for a first look: 0; waiting for a second look: 0; with first-look points under the bar only (not sent on): 31; points the second look rejected: 1; typos dropped as misreadings (a word the app's text does not have): 2; requests without an answer: 0.
This month: 1265 of 4000 first looks and 57 of 400 second looks.

| kind | severity | shot | what |
|---|---|---|---|
| cut_text | medium | `api35/411-f200__light__car__check-check` part 1 | top app bar, yellow plate chip right of the share button: The plate text "12-345-67" is wider than its yellow box: the final digit "7" extends past the right border of the chip, so it is drawn over the border and outside the yellow fill. |

Points the second look rejected (listed while the review is report only, to measure what it misses):

| shot | the first look's point | why it was rejected |
|---|---|---|
| `api31/411-extra__auto-light` | The attribution sentence is cut off by the bottom navigation bar; its line is partly hidden under the tab bar, so the sentence is clipped and cannot be read in | The page scrolls, and content running under the fixed bottom bar, even mid-sentence, is expected scrolling behaviour and not a defect. |
