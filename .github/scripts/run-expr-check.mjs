// Audit 6.12 W2-03: no text a dispatcher or an event can choose is pasted into a shell line. A `${{ }}` in a run: block that reads
// inputs.<name> (a string input), github.event.* or github.head_ref fails the Alert router check; pass the value through env: instead
// and check it in the shell. Boolean and choice inputs are allowed (GitHub fixes their values).
// usage: node run-expr-check.mjs [selftest]
import fs from "node:fs";
import path from "node:path";

const RISKY = /\b(github\.event\.|github\.head_ref\b|inputs\.([A-Za-z_][\w-]*))/g;
const ind = s => s.length - s.trimStart().length;

// typed inputs of workflow_dispatch / workflow_call: name -> type ("string" when no type line)
function inputTypes(lines) {
  const t = {};
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*inputs:\s*$/.test(lines[i])) continue;
    const base = ind(lines[i]);
    let j = i + 1, nameInd = -1, name = "";
    for (; j < lines.length; j++) {
      const l = lines[j];
      if (!l.trim() || l.trim().startsWith("#")) continue;
      if (ind(l) <= base) break;
      const m = l.match(/^\s*([A-Za-z_][\w-]*):\s*$/);
      if (m && (nameInd < 0 || ind(l) === nameInd)) { nameInd = ind(l); name = m[1]; t[name] = "string"; continue; }
      const ty = l.match(/^\s*type:\s*([a-z]+)/);
      if (ty && name) t[name] = ty[1];
    }
    i = j - 1;
  }
  return t;
}

export function check(text, file = "workflow.yml") {
  const lines = text.split("\n"), types = inputTypes(lines), bad = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(-\s+)?run:\s*(.*)$/);
    if (!m) continue;
    const keyInd = m[1].length + (m[2] ? m[2].length : 0), body = [[i, m[3]]];
    let j = i + 1;
    if (/^[|>][-+]?\s*(#.*)?$/.test(m[3].trim())) for (; j < lines.length && (!lines[j].trim() || ind(lines[j]) > keyInd); j++) body.push([j, lines[j]]);
    for (const [n, t] of body) for (const e of t.matchAll(/\$\{\{([^}]*)\}\}/g)) for (const r of e[1].matchAll(RISKY)) {
      if (r[2] && ["boolean", "choice", "number"].includes(types[r[2]])) continue;
      bad.push(`${file}:${n + 1}: ${r[0].replace(/\.$/, ".*")} in a run line; pass it through env:`);
    }
    i = j - 1;
  }
  return bad;
}

function selftest() {
  let n = 0, f = 0;
  const ok = (c, msg) => { n++; if (!c) { f++; console.log("FAIL " + msg); } };
  const wf = `on:
  workflow_dispatch:
    inputs:
      dry_run:
        type: boolean
      pick:
        type: choice
        options: [a, b]
      q:
        description: "free text"
jobs:
  a:
    steps:
      - run: node x.mjs \${{ inputs.dry_run && '--dry' || '' }} \${{ inputs.pick }}
      - run: |
          echo "\${{ inputs.q }}"
          echo ok
        env:
          Q: \${{ inputs.q }}
      - name: b
        run: echo "\${{ github.event.issue.title }}" \${{ github.event_name }}
      - run: echo "$Q"
        env:
          Q: \${{ github.head_ref }}
`;
  const b = check(wf);
  ok(b.length === 2, "two findings: " + JSON.stringify(b));
  ok(b[0]?.includes(":16:") && b[0].includes("inputs.q"), "the string input in a run block");
  ok(b[1]?.includes(":21:") && b[1].includes("github.event."), "an event field in a run line (event_name is fine)");
  ok(check("jobs:\n  a:\n    steps:\n      - run: echo ${{ inputs.z }}\n").length === 1, "an undeclared input counts as a string");
  ok(check("      - run: echo ${{ secrets.X }} ${{ github.sha }}\n").length === 0, "secrets and fixed context are not this check's");
  console.log(f ? `selftest FAILED ${f}/${n}` : `selftest ok (${n} checks)`);
  return f ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  if (process.argv[2] === "selftest") process.exit(selftest());
  const dir = ".github/workflows", bad = [];
  for (const f of fs.readdirSync(dir).filter(f => /\.ya?ml$/.test(f)).sort()) bad.push(...check(fs.readFileSync(path.join(dir, f), "utf8"), path.join(dir, f)));
  if (bad.length) { console.log(bad.join("\n")); process.exit(1); }
  console.log("run lines: no dispatcher or event text inside");
}
