#!/usr/bin/env bash
# The ministry's recall lists per maker (r) and its catalogue of versions (c), from branch catalog-data (written by catalog.yml), into cat-data/:
# the recall sections of the model, brand and check pages (model-recalls.mjs), and the real cars that a recall or a settlement is matched to (carsOf in pages.mjs). Three tries, then the run stops: until 24.12.2026 a failed read only printed a warning, and a
# monthly run could publish every model page without its recall section and stay green (CEO audit 24.12.2026, F-B-8).
# run: bash .github/scripts/recall-lists.sh   (after a checkout; magazine.yml, pages-rebuild.yml and seo-check.yml)
set -uo pipefail
dir="${CAT_DIR:-cat-data}"
for i in 1 2 3; do
  if git fetch -q --depth 1 origin catalog-data && mkdir -p "$dir" && git archive FETCH_HEAD r c meta.json | tar -x -C "$dir"; then
    n=$(find "$dir/r" -name '*.json' | wc -l); k=$(find "$dir/c" -name '*.json' | wc -l)
    if [ "$n" -ge 100 ] && [ "$k" -ge 1000 ] && [ -s "$dir/meta.json" ]; then echo "recall lists: $n files, catalogue: $k files"; exit 0; fi
    echo "recall lists: only $n files, catalogue: only $k files (try $i)"
  else
    echo "recall lists: the branch could not be read (try $i)"
  fi
  if [ "$i" -lt 3 ]; then sleep $((i * ${RECALL_WAIT:-10})); fi
done
echo "::error::the recall lists (branch catalog-data) could not be read: the pages would lose their recall sections, so nothing is built"
exit 1
