#!/usr/bin/env bash
# A bot's own state, read back from its branch: last-state.sh <branch> <dir> [file ...]   (no file named: every file of the branch)
# Run from a checkout of the repository. No such branch = a first run, and the directory stays empty. A branch that is there and cannot be
# read stops with an error after four tries: until 24.12.2026 it counted as a first run too, so the bot started from nothing and then
# replaced the stored state with that. Test: last-state.sh --selftest
# last-state.sh --clone <branch> <dir>: the same, as a clone the job can add to and push (no branch: no <dir>/.git)
set -euo pipefail

load() {
  local clone=""; if [ "$1" = --clone ]; then clone=1; shift; fi
  local b=$1 d=$2 c i; shift 2; mkdir -p "$d"
  for i in 1 2 3 4; do
    c=0; git ls-remote --exit-code origin "refs/heads/$b" > /dev/null 2>&1 || c=$?
    if [ $c = 2 ]; then echo "no branch $b yet: a first run"; return 0; fi
    if [ $c = 0 ] && [ -n "$clone" ]; then
      if git clone -q --depth=1 --branch "$b" "$(git remote get-url origin)" "$d" 2> /dev/null; then echo "$b was read"; return 0; fi
    elif [ $c = 0 ] && git fetch -q --depth=1 origin "refs/heads/$b" 2> /dev/null; then
      if ! git archive FETCH_HEAD "$@" | tar -x -C "$d"; then echo "::error::the branch $b has no ${*:-files}"; return 1; fi
      echo "the last state was read from $b"; return 0
    fi
    [ $i = 4 ] || sleep "${LAST_STATE_WAIT:-$((i * 5))}"
  done
  echo "::error::the branch $b could not be read: stopped here, so the state stored there is not replaced"; return 1
}

selftest() {
  local t bad=0; t=$(mktemp -d); export LAST_STATE_WAIT=0 GIT_CONFIG_GLOBAL=/dev/null
  ok() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3: got '$1', wanted '$2'"; bad=1; fi; }
  local me; me=$(cd "$(dirname "$0")" && pwd)/$(basename "$0")
  git init -q --bare "$t/far.git"; git init -q "$t/here"; cd "$t/here"; git remote add origin "$t/far.git"
  g() { git -c user.name=t -c user.email=t@example.com "$@"; }
  git checkout -q -b bot; echo one > history.json; echo two > other.txt; git add -A; g commit -qm s; git push -q origin bot; git checkout -q -b main; git rm -q history.json other.txt
  local out code
  run() { code=0; out=$(bash "$me" "$@" 2>&1) || code=$?; }
  run bot a history.json;  ok "$code $(cat a/history.json) $(ls a | wc -l)" "0 one 1" "the named file is read, and only that one"
  run bot b;               ok "$code $(ls b | tr '\n' ' ')" "0 history.json other.txt " "no name: every file of the branch"
  run none c history.json; ok "$code $(ls c | wc -l)" "0 0" "no such branch: a first run, nothing in the directory"
  run bot d missing.json;  ok "$code $(ls d | wc -l)" "1 0" "the branch is there without the file: stopped"
  run bo e history.json;   ok "$code $(ls e | wc -l)" "0 0" "a part of a branch's name is not that branch"
  run --clone bot g;       ok "$code $(cat g/other.txt) $(git -C g rev-parse --abbrev-ref HEAD)" "0 two bot" "--clone: a clone of the branch, ready for a commit"
  run --clone none h;      ok "$code $([ -d h/.git ] && echo repo || echo empty)" "0 empty" "--clone, no such branch: a first run"
  git remote set-url origin "$t/gone.git"
  run --clone bot i;       ok "$code $([ -d i/.git ] && echo repo || echo empty)" "1 empty" "--clone, the repository cannot be reached: stopped"
  run bot f history.json;  ok "$code $(ls f | wc -l)" "1 0" "the repository cannot be reached: stopped, not a first run"
  case "$out" in *"is not replaced"*) ok 1 1 "and it says why" ;; *) ok "$out" "…is not replaced" "and it says why" ;; esac
  cd /; rm -r "$t"; [ $bad = 0 ] && echo "last-state selftest ok"; return $bad
}

if [ "${1:-}" = --selftest ]; then selftest; else load "$@"; fi
