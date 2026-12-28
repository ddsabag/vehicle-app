# The sizes job

What the ministry's registers do not say about a car: length, width, height, wheelbase, weight ready to drive, top speed, cylinders, the official electric range and consumption, 0-100 km/h.

- `../specs.mjs` builds `specs/<maker code>.json`, one file a maker, monthly (`.github/workflows/models.yml`, job `specs`; by hand with `specs_only`). The car page reads the file of the car's maker (`specFile`, `specRead`, `specOf` in `index.html`), and the daily check (`site-data-audit.mjs`) reads it a second time.
- A figure on which the sources do not agree is 0, and the page has no line for it.
- Before anything is published the build is checked against the files of the month before: no field may lose more than 3 points of its cover, few cars may change a figure, no more than 3% of the cars may have a total weight that is an empty one, and a model code may not jump between two wheelbases (`jumps`: 0.03% of the cars now, 0.28% before the generations were told apart by their codes; it stops at 0.15%). A maker of 300 cars or more whose sizes went altogether stops it too: on 28.12.2026 the page began to call KG Mobility "KGM", the tables here knew only its older name, and 5,809 cars would have lost every figure without a sound. `SKIP_GATE=1` publishes anyway; read the log first.

## Sources and licences

| Figures | Source | Licence |
|---|---|---|
| sizes, weight, top speed, cylinders, electric range and consumption | the Dutch vehicle register, [opendata.rdw.nl](https://opendata.rdw.nl/) (vehicles `m9d7-ebf2`, fuel `8ys7-d773`) | CC0 |
| the makers' published sizes (`generations.json`) | the tables of the German Wikipedia, read on 25.12.2026 | CC BY-SA 4.0 |
| published sizes the German tables leave open (`extra.mjs`) | the English Wikipedia, five rows from the German one; the long hybrids made in Korea and the six-seat Model Y also from the makers' own pages and the importer's sheet (28.12.2026) | CC BY-SA 4.0 |
| 0-100 (`accel.json`, 269 articles in `accel-sources.json`) | the tables of the German Wikipedia, read on 25.12.2026 | CC BY-SA 4.0 |
| 0-100 of the version sold in Israel (`READ` in `seconds.mjs`, about 90 rows) | published in the Israeli car press, read by hand on 28.12.2026, one page a model | single facts |

`generations.json`, `extra.mjs`, `accel.json` and every file in `specs/` hold figures out of Wikipedia's tables, so they are under **CC BY-SA 4.0** (https://creativecommons.org/licenses/by-sa/4.0/), not under the licence of the code. Changed: the figures were taken out of the tables, matched to the model codes of the Israeli register, turned into centimetres and rounded; the authors are in the history of each article. The page https://luchit.app/sources/ (`sources.mjs`) names the articles a build used, and the job writes it anew every month.

A Dutch licence plate is only ever held in memory (`rdw.mjs`): never in a file, a log or an error message.

## How a version finds its figures

1. `match.mjs`, `names.mjs`: the same car in the Dutch register is the same brand, name, engine size, body, gross weight and year. The gross weight is the same number in both registers, so it tells the trim. Four levels: the very same version; the years around; the name with that engine; the version's code in other years.
2. `published.mjs`: the generation of the makers' published sizes, by name, year, body, the Dutch wheelbase and the version's own code.
   - **A code stays with its generation.** An importer sells the old car for a year or two beside the new one, so the years of the *code* decide and not the year of the car: a generation that began after the code did, or ended more than two years before it did, is not its own (a few cars before or after the rest are the slip of a date). Where two are left, the codes these years have settled say which one's look like it. Checked by leaving out each code in turn: 1,600,021 cars right, 68 wrong. It is switched off for Ford, Jeep, Chrysler, Cadillac, SsangYong, Land Rover and the new BMW codes, which look alike over the generations.
   - The first three figures of a Mercedes code are its series and the fourth its body.
   - Dutch cars of another generation (`apart`) are left out before the two registers are matched: those nearer to it in length, wheelbase and width than to the car's own.
3. `extra.mjs`: rows read by hand, for what the tables leave open: a range for the whole model, two lengths told apart by the code, the doors, the seats or the trim. A long body that is sold here and not in Europe stands here as well (Sportage and Tucson hybrids from Korea, codes PU3DG, PV3DG and JADD1): the Dutch register has the same name with the short body, and a table that gives a range for the whole model does not say so. A row that names a code (`c`) or says `w: 1` beats the Dutch register where they are more than 3 cm apart; `s: 1` only fills a gap.
   - **Commercial versions** (type M) take their sizes only from the very same version in the Dutch register, or from a row that says `T: "M"` or `T: "PM"`. The small vans of one family (Berlingo, Combo, Doblo, Rifter, Toyota City, Proace City) need such rows: the short and the long body stand there with nearly the same gross weight, and three cargo vans once made a short five-seat car 475 cm long. The trim says which is which here (MAXI is the long one), and Toyota writes it in the code.
4. `sizes.mjs`: which of them is right when they differ by more than 3 cm. Known habits of that register: Mercedes writes the longest, widest and highest a version of the series may be, Audi's Q3, Q7 and Q8 the lowest height of the suspension; the published widths are often given with the mirrors. A figure this year leaves open is the one the same code has in the nearest years.
5. `range.mjs`: electric range and consumption (WLTP) of cars of the same version. Two batteries under one version give none. A plug-in hybrid gets a range and no consumption, because its figure there is a weighted average with the petrol engine.
6. `seconds.mjs`: 0-100 is a published figure (`am` 1) where there is one: a row read by hand for the version sold here, else the maker's in an article. The rest is worked out (`am` 0), and the page calls it an estimate:
   - `accel.mjs` reckons it from power, weight, fuel, drive and gearbox.
   - **A regular hybrid is not reckoned.** For one the register writes the petrol engine's power alone and for the next the whole system's, and nothing in it says which: a Jaecoo 5 (143 hp written, 224 in truth) came out at 9.2 seconds and a Chery FX (246) at 6.4, and both take 7.9. It gets the figure of the maker's nearest hybrid with the same engine (`sister`), scaled by the weight. Tried on the hybrids whose figure is known: told from another version 95% of the cars are within .4 of a second; told from another model altogether 71% within .5 and 85% within 1. Without such a car there is no line. Only the mild hybrids (`MILD`) are reckoned like a petrol car.
   - A plug-in hybrid is never worked out.
   - What is published can be another car's: an article's figure of the petrol HS stood for the plug-in EHS, and the figures given for the new Jimny are the old one's. A row of `READ` puts it right, 0 for no line and `null` for "not the article's".

The weight is the Dutch weight ready to drive less the driver's 75 kg, and the middle of a band of 50 kg that holds at least 80% of those cars. For a commercial version only Dutch cars of its own kind count, up to three seats or more than three: a five-seat van weighed by cargo vans came out about 100 kg too light. Where there are none of its kind it has no weight. Seats decide nothing else: many Dutch owners register an SUV or a pickup as a van with two seats.

## Total weights that are empty ones (`weight.mjs`)

For about 71,000 private cars the Israeli register holds the empty weight in the place of the total one (a Mazda 3 of 2011: 1,277 kg). Told as "total weight allowed" it is wrong, and a 0-100 reckoned from it came out about a second too quick.

- Where the car's own weight `e` is known, a total has to leave room for the people: no sound one of a car with four seats or more is under `e` + 300, and the empty ones end at `e` + 252. The line is `e` + 280.
- A two-seater carries less: its sound totals begin at `e` + 190 (Corvette, MG Cyberster), its empty ones end at `e` + 75. Its line stands in the field `u`, `e` + 110.
- Where `e` is not known, the own weight is estimated from the size, engine, power, drive and year (least squares over 39,477 versions of 3.02 million cars, spread 5.3%), and `u` is that estimate and 150 kg. Tried on the cars whose own weight is known: it finds 99.2% of the empty totals and takes 24 cars of 3 million for empty that are not. Two-seaters get no estimate.
- The page (`specWeight` in `index.html`) does not show a total under `u`, or under `e` + 280 where there is no `u`.
- The 0-100 of such a car is reckoned from 1.28 times its own weight: all 12,079 cars with a maker's figure to compare come out within a second of it. An empty two-seater (522 cars, MR2 and MX-5) gets none: no light two-seater here has a maker's figure to try the reckoning on.
- The build stops when more than 3% of the cars are held to have an empty total (1.8% now).

## Against a third source

A third source, 1,457 tables of 730 English articles, was laid beside the result on 25.12.2026: the wheelbase agrees for 98.7% of the cars, the height for 98.5%, the width for 97.9% and the length for 95.1% (most of the rest are the lengths of another market).

## Work on it

    node .github/scripts/specs.mjs --selftest                      offline, made-up registers
    git fetch --depth 1 origin catalog-data && mkdir -p cat-data && git archive FETCH_HEAD meta.json c | tar -x -C cat-data
    node --max-old-space-size=6000 .github/scripts/specs.mjs cat-data      about 4 minutes, writes out/specs and out/sources
    node .github/scripts/specs/sources.mjs                         the sources page again, after the look of terms/ changed

`RDW_DIR=<folder>` keeps the Dutch rows there and reads them again, while the rules are being changed.
