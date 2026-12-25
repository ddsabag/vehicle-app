# The sizes job

What the ministry's registers do not say about a car: length, width, height, wheelbase, weight ready to drive, top speed, cylinders, the official electric range and consumption, 0-100 km/h.

- `../specs.mjs` builds `specs/<maker code>.json`, one file a maker, monthly (`.github/workflows/models.yml`, job `specs`; by hand with `specs_only`). The car page reads the file of the car's maker (`specFile`, `specRead`, `specOf` in `index.html`), and the daily check (`site-data-audit.mjs`) reads it a second time.
- A figure on which the sources do not agree is 0, and the page has no line for it.
- Before anything is published the build is checked against the files of the month before: no field may lose more than 3 points of its cover, few cars may change a figure, and a model code may not jump between two wheelbases (`jumps`: 0.03% of the cars now, 0.28% before the generations were told apart by their codes; it stops at 0.15%). `SKIP_GATE=1` publishes anyway; read the log first.

## Sources and licences

| Figures | Source | Licence |
|---|---|---|
| sizes, weight, top speed, cylinders, electric range and consumption | the Dutch vehicle register, [opendata.rdw.nl](https://opendata.rdw.nl/) (vehicles `m9d7-ebf2`, fuel `8ys7-d773`) | CC0 |
| the makers' published sizes (`generations.json`) | the tables of the German Wikipedia, read on 25.12.2026 | CC BY-SA 4.0 |
| published sizes the German tables leave open (`extra.mjs`) | the English Wikipedia, five rows from the German one | CC BY-SA 4.0 |
| 0-100 (`accel.json`, 269 articles in `accel-sources.json`) | the tables of the German Wikipedia, read on 25.12.2026 | CC BY-SA 4.0 |

`generations.json`, `extra.mjs`, `accel.json` and every file in `specs/` hold figures out of Wikipedia's tables, so they are under **CC BY-SA 4.0** (https://creativecommons.org/licenses/by-sa/4.0/), not under the licence of the code. Changed: the figures were taken out of the tables, matched to the model codes of the Israeli register, turned into centimetres and rounded; the authors are in the history of each article. The page https://luchit.app/sources/ (`sources.mjs`) names the articles a build used, and the job writes it anew every month.

A Dutch licence plate is only ever held in memory (`rdw.mjs`): never in a file, a log or an error message.

## How a version finds its figures

1. `match.mjs`, `names.mjs`: the same car in the Dutch register is the same brand, name, engine size, body, gross weight and year. The gross weight is the same number in both registers, so it tells the trim. Four levels: the very same version; the years around; the name with that engine; the version's code in other years.
2. `published.mjs`: the generation of the makers' published sizes, by name, year, body, the Dutch wheelbase and the version's own code.
   - **A code stays with its generation.** An importer sells the old car for a year or two beside the new one, so the years of the *code* decide and not the year of the car: a generation that began after the code did, or ended more than two years before it did, is not its own (a few cars before or after the rest are the slip of a date). Where two are left, the codes these years have settled say which one's look like it. Checked by leaving out each code in turn: 1,600,021 cars right, 68 wrong. It is switched off for Ford, Jeep, Chrysler, Cadillac, SsangYong, Land Rover and the new BMW codes, which look alike over the generations.
   - The first three figures of a Mercedes code are its series and the fourth its body.
   - Dutch cars of another generation (`apart`) are left out before the two registers are matched: those nearer to it in length, wheelbase and width than to the car's own.
3. `extra.mjs`: rows read by hand, for what the tables leave open: a range for the whole model, two lengths told apart by the code, the doors or the trim. A row that names a code (`c`) or says `w: 1` beats the Dutch register where they are more than 3 cm apart; `s: 1` only fills a gap.
4. `sizes.mjs`: which of them is right when they differ by more than 3 cm. Known habits of that register: Mercedes writes the longest, widest and highest a version of the series may be, Audi's Q3, Q7 and Q8 the lowest height of the suspension; the published widths are often given with the mirrors. A figure this year leaves open is the one the same code has in the nearest years.
5. `range.mjs`: electric range and consumption (WLTP) of cars of the same version. Two batteries under one version give none. A plug-in hybrid gets a range and no consumption, because its figure there is a weighted average with the petrol engine.
6. `accel.mjs`: 0-100 is the maker's figure where an article has it (`am` 1), else it is reckoned from power, weight, fuel, drive and gearbox (`am` 0), and the page calls it an estimate.

The weight is the Dutch weight ready to drive less the driver's 75 kg, and the middle of a band of 50 kg that holds at least 80% of those cars. The gross weight of about 42,000 cars in the Israeli register is really their empty one; the page finds that out with this weight and does not show it.

A third source, 1,457 tables of 730 English articles, was laid beside the result on 25.12.2026: the wheelbase agrees for 98.7% of the cars, the height for 98.5%, the width for 97.9% and the length for 95.1% (most of the rest are the lengths of another market).

## Work on it

    node .github/scripts/specs.mjs --selftest                      offline, made-up registers
    git fetch --depth 1 origin catalog-data && mkdir -p cat-data && git archive FETCH_HEAD meta.json c | tar -x -C cat-data
    node --max-old-space-size=6000 .github/scripts/specs.mjs cat-data      about 4 minutes, writes out/specs and out/sources
    node .github/scripts/specs/sources.mjs                         the sources page again, after the look of terms/ changed

`RDW_DIR=<folder>` keeps the Dutch rows there and reads them again, while the rules are being changed.
