# The sizes job

What the ministry's registers do not say about a car: length, width, height, wheelbase, weight ready to drive, top speed, cylinders, the official electric range and consumption, 0-100 km/h.

- `../specs.mjs` builds `specs/<maker code>.json`, one file a maker, monthly (`.github/workflows/models.yml`, job `specs`; by hand with `specs_only`). The car page reads the file of the car's maker (`specFile`, `specRead`, `specOf` in `index.html`), and the daily check (`site-data-audit.mjs`) reads it a second time.
- A figure on which the sources do not agree is 0, and the page has no line for it.
- Before anything is published the build is checked against the files of the month before: no field may lose more than 3 points of its cover, and few cars may change a figure. `SKIP_GATE=1` publishes anyway; read the log first.

## Sources and licences

| Figures | Source | Licence |
|---|---|---|
| sizes, weight, top speed, cylinders, electric range and consumption | the Dutch vehicle register, [opendata.rdw.nl](https://opendata.rdw.nl/) (vehicles `m9d7-ebf2`, fuel `8ys7-d773`) | CC0 |
| the makers' published sizes (`generations.json`) | the tables of the German Wikipedia, read on 25.12.2026 | CC BY-SA 4.0 |
| published sizes the German tables leave open (`extra.mjs`) | the English Wikipedia, four rows from the German one | CC BY-SA 4.0 |
| 0-100 (`accel.json`, 269 articles in `accel-sources.json`) | the tables of the German Wikipedia, read on 25.12.2026 | CC BY-SA 4.0 |

`generations.json`, `extra.mjs`, `accel.json` and every file in `specs/` hold figures out of Wikipedia's tables, so they are under **CC BY-SA 4.0** (https://creativecommons.org/licenses/by-sa/4.0/), not under the licence of the code. Changed: the figures were taken out of the tables, matched to the model codes of the Israeli register, turned into centimetres and rounded; the authors are in the history of each article. The page https://luchit.app/sources/ (`sources.mjs`) names the articles a build used, and the job writes it anew every month.

A Dutch licence plate is only ever held in memory (`rdw.mjs`): never in a file, a log or an error message.

## How a version finds its figures

1. `match.mjs`, `names.mjs`: the same car in the Dutch register is the same brand, name, engine size, body, gross weight and year. The gross weight is the same number in both registers, so it tells the trim. Four levels: the very same version; the years around; the name with that engine; the version's code in other years.
2. `published.mjs`: the generation of the makers' published sizes, by name, year, body, the Dutch wheelbase and the version's own code.
3. `sizes.mjs`: which of the two is right when they differ by more than 3 cm. Known habits: Mercedes writes the length of the longest variant there, Audi's Q7 and Q8 the lowest height of the air suspension; published widths are often given with the mirrors.
4. `range.mjs`: electric range and consumption (WLTP) of cars of the same version. Two batteries under one version give none. A plug-in hybrid gets a range and no consumption, because its figure there is a weighted average with the petrol engine.
5. `accel.mjs`: 0-100 is the maker's figure where an article has it (`am` 1), else it is reckoned from power, weight, fuel, drive and gearbox (`am` 0), and the page calls it an estimate.

The weight is the Dutch weight ready to drive less the driver's 75 kg, and the middle of a band of 50 kg that holds at least 80% of those cars. The gross weight of about 42,000 cars in the Israeli register is really their empty one; the page finds that out with this weight and does not show it.

## Work on it

    node .github/scripts/specs.mjs --selftest                      offline, made-up registers
    git fetch --depth 1 origin catalog-data && mkdir -p cat-data && git archive FETCH_HEAD meta.json c | tar -x -C cat-data
    node --max-old-space-size=6000 .github/scripts/specs.mjs cat-data      about 4 minutes, writes out/specs and out/sources
    node .github/scripts/specs/sources.mjs                         the sources page again, after the look of terms/ changed

`RDW_DIR=<folder>` keeps the Dutch rows there and reads them again, while the rules are being changed.
