### Visual review (ui): 0 findings, 0 new

2026-12-05 11:10 UTC, screenshots of https://github.com/ddsabag/vehicle-app/actions/runs/47510481745. Report only: nothing here fails a run.

Shots: 384; kept their verdict (unchanged): 300; first look now: 84; second look now: 1; waiting for a first look: 0; waiting for a second look: 0; with first-look points under the bar only (not sent on): 117; points the second look rejected: 3; typos dropped as misreadings (a word the app's text does not have): 33; requests without an answer: 0.
This month: 984 of 4000 first looks and 11 of 400 second looks.

No confirmed finding.

Points the second look rejected (listed while the review is report only, to measure what it misses):

| shot | the first look's point | why it was rejected |
|---|---|---|
| `buy-ask-above-buy-390-dark` | A toast message sits on top of the question list and covers the end of the list items (the first item's text is hidden behind it, e.g. the start of the bullet a | The toast is a temporary floating message fixed to the screen, drawn over content that scrolls under it, which the rules say is not a defect. |
| `buy-km-low-overview-390-dark` | A white toast notification sits on top of the 'עלה לכביש' label and date row, hiding the label's text (only 'עלה לכבי' and '05/2021' partly visible), so the veh | This is a transient toast, shown briefly after the user taps 'נשמר'. It is a floating notification drawn over scrolling content, which is expected, not a defect. |
| `shared-recv-buy-320-light` | The step card labels 'ביום הרכישה' and 'לפני שמירת' (second-to-last and last cards) are cut off by the bottom sheet that covers them; the label text is hidden u | The fixed bottom sheet covers content that scrolls beneath it. That is scrolling behaviour, not a defect. The labels are also not the ones the claim names: the cards read 'ביום הרכישה', 'לפני' and 'לפ |
