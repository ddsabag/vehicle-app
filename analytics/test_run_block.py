#!/usr/bin/env python3
"""Offline test of run.py's Sunday block: waiting.mjs faked through subprocess.run (nothing waits, something waits, a source not read, crash with
or without output, timeout, node missing, empty, no file, oversized); GA, sources and notify mocked, nothing is sent and no network is used.
Checks: the numbers are always sent whole, the first and the last line fit what the block says, the message stays under Telegram's limit, the
public log gets no block text, and sent=1 (the summary mark) is written whenever the message went out.
  python3 -I -B analytics/test_run_block.py"""
import contextlib, io, os, subprocess, sys, tempfile, types
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import sample  # noqa: E402
ga = types.ModuleType("ga"); ga.collect = lambda per, cfg: sample.make(per, "busy"); sys.modules["ga"] = ga
src = types.ModuleType("sources"); src.collect_all = lambda per, cfg: (sample.extras("busy"), []); sys.modules["sources"] = src
import notify, run  # noqa: E402
n = bad = 0
def ok(c, m):
    global n, bad; n += 1
    if not c: bad += 1; print("FAIL", m)
SENT = []
notify.send_all = lambda subject, text, html, silent=True: (SENT.append(text) or (["telegram"], []))
REAL, TMP = subprocess.run, tempfile.TemporaryDirectory()
FALLBACK = "⚠️ הרשימה «מחכה לך» לא נבנתה השבוע (הדוח עצמו תקין)."
BODY = {"ok": "⏳ מחכה לך: אין כלום השבוע ✓\n\n🔧 תקלות השבוע: לא היו.", "waits": "⏳ מחכה לך (2)\n• דבר אחד · מאז 01.10\n• דבר שני\n\n🔧 תקלות השבוע: 5, כולן נפתרו.",
        "part": "⏳ מחכה לך (1)\n• דבר אחד\n⚠️ רשימת ההתראות לא נקראה הפעם.", "blind": "⚠️ הלוח לא נקרא הפעם.\n⚠️ רשימת ההתראות לא נקראה הפעם.",
        "crash": None, "crashw": "⏳ half-written block", "empty": "  \n", "nofile": None,
        "huge": "⏳ מחכה לך (200)\n" + "\n".join("• שורה ארוכה מאוד " + "א" * 60 + f" {i}" for i in range(200))}
def fake(mode):
    def f(argv, **kw):
        assert argv[0] == "node" and argv[1].endswith(os.path.join(".github", "scripts", "waiting.mjs")) and kw.get("timeout") == 120, argv
        if mode == "missing": raise FileNotFoundError("node")
        if mode == "timeout": raise subprocess.TimeoutExpired(argv, 120)
        if BODY[mode] is not None: open(argv[2], "w", encoding="utf-8").write(BODY[mode])
        return subprocess.CompletedProcess(argv, {"crash": 1, "crashw": 1}.get(mode, 0), b"", b"Error: boom 12345")
    return f
def boom(*a, **k): raise RuntimeError("x")
def main(mode, route="all", argv=("--send",), stale=False):
    out = tempfile.mkdtemp(dir=TMP.name); go = os.path.join(out, "gh_output"); open(go, "w").close()
    if stale: open(os.path.join(out, "waiting.txt"), "w").write("STALE BLOCK")
    os.environ.update(GITHUB_OUTPUT=go, ALERT_ROUTE=route, GITHUB_RUN_ID="1", GITHUB_SERVER_URL="https://github.com", GITHUB_REPOSITORY="o/r"); os.environ.pop("SCHEDULE", None)
    run.subprocess.run = fake(mode); SENT.clear(); sys.argv = ["run.py", *argv, "--out", out]
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf): rc = run.main()
    finally: run.subprocess.run = REAL
    s = SENT[0] if SENT else None
    if s is not None:   # the Telegram standard's tag line comes first, above the block; the checks below read what follows it
        ok(s.split("\n", 1)[0] == ("🟠 לטיפול, כשנוח · סיכום השבוע" if mode in ("waits", "part", "huge") and run.with_block is not boom else "🔵 לידיעה · סיכום השבוע"), f"{mode}: tag line first {s[:40]!r}"); s = s.split("\n", 1)[1]
    return rc, s, open(go).read(), buf.getvalue()

# the numbers as they are sent without the block, and the three last lines (the sample week has anomalies)
wb = run.with_block; run.with_block = lambda head, text, limit=4000: text
brief = main("ok")[1]; run.with_block = wb
REST = " החריגות נבדקות ומטופלות בשרשורים, ומה שיצטרך אותך יגיע בנפרד."
CLEAR, WAITS, BLIND = "👌 לא צריך לעשות כלום." + REST, "👉 מה לעשות: מה שברשימה «מחכה לך» למעלה, כשנוח." + REST, "👌 במספרים אין מה לעשות." + REST
ok(bool(brief) and brief.startswith("📊 לוחית, דוח שבועי") and brief.count(CLEAR) == 1, "brief built")
ok(run.closing([]) == "👌 לא צריך לעשות כלום." and run.closing([], True) == "👉 מה לעשות: מה שברשימה «מחכה לך» למעלה, כשנוח. במספרים אין מה לעשות." and run.closing([], False, False) == "👌 במספרים אין מה לעשות.", "a week without anomalies")
rc, text, _, _ = main("ok")
ok(rc == 0 and text == BODY["ok"] + "\n\n" + brief, "ok: block on top, blank line, brief below")
# mode, expected start, last line: "nothing to do" only when the list was read and is empty
for mode, head, last in [("ok", BODY["ok"], CLEAR), ("waits", BODY["waits"], WAITS), ("part", BODY["part"], WAITS), ("blind", BODY["blind"], BLIND), ("huge", "⏳ מחכה לך (200)\n• שורה", WAITS),
        ("crash", FALLBACK, BLIND), ("crashw", FALLBACK, BLIND), ("timeout", FALLBACK, BLIND), ("missing", FALLBACK, BLIND), ("empty", FALLBACK, BLIND), ("nofile", FALLBACK, BLIND)]:
    rc, text, gho, log = main(mode); c = mode
    ok(rc == 0 and text is not None and text.endswith("\n\n" + brief.replace(CLEAR, last)), c + ": brief sent whole, with its last line")
    ok(text.startswith(head), f"{c}: head {text[:40]!r}")
    ok(gho == "sent=1\n", f"{c}: mark {gho!r}")
    ok(run.u16(text) <= 4000, f"{c}: under the Telegram limit ({run.u16(text)})")
    blk = [l for l in log.splitlines() if not l.startswith(("report built:", "sent via:"))]
    ok(all(l.startswith("waiting block skipped: ") and l.split(": ")[1].isidentifier() for l in blk) and "boom" not in log and "שורה" not in log and "דבר" not in log, f"{c}: the public log holds no block text {log!r}")
ok(main("huge")[1].split("\n\n")[0].endswith("\n…"), "huge: head cut at a line end with …")
rc, text, _, _ = main("nofile", stale=True)
ok("STALE" not in text and text.startswith(FALLBACK), "a stale waiting.txt is never reused")
run.with_block = boom
rc, text, gho, _ = main("waits"); ok(rc == 0 and text == brief.replace(CLEAR, BLIND) and gho == "sent=1\n", "with_block raising: the brief alone, without an all-clear, marked")
run.with_block = wb
notify.send_all = lambda subject, text, html, silent=True: ([], ["telegram: HTTP 500"])
rc, _, gho, _ = main("ok"); ok(rc == 1 and gho == "", "nothing delivered: red run, not marked")
notify.send_all = lambda subject, text, html, silent=True: (SENT.append(text) or (["telegram"], []))
# with_block: the block is cut or dropped, never the brief (UTF-16 count)
t = run.with_block("🧾 head\n• a\n• b", "x" * 3995); ok(t == "x" * 3995, "no room: block dropped")
t = run.with_block("🧾 head\n• a\n• " + "b" * 50, "x" * 3940); ok(t.startswith("🧾 head\n• a\n…\n\n") and t.endswith("x" * 3940) and run.u16(t) <= 4000, "cut at a line end " + repr(t[:30]))
t = run.with_block("🧾 " + "😀" * 1000, "x" * 2000); ok(run.u16(t) <= 4000 and t == "x" * 2000, "UTF-16 length (emoji are 2 units)")
t = run.with_block("🧾 a", "x" * 100); ok(t == "🧾 a\n\n" + "x" * 100, "fits: whole")
# the file is a message of its own: as quiet as the text
posts = []; keep = notify._post; notify._post = lambda url, data, headers: posts.append((url.rsplit("/", 1)[1], data))
os.environ.update(TELEGRAM_BOT_TOKEN="t", TELEGRAM_CHAT_ID="1"); f = os.path.join(TMP.name, "r.html"); open(f, "w").write("<p>x</p>")
for quiet in (True, False):
    posts.clear(); notify.telegram("x", f, silent=quiet); doc = next(d for u, d in posts if u == "sendDocument")
    ok([u for u, _ in posts] == ["sendMessage", "sendDocument"] and (b"disable_notification=true" in posts[0][1]) == quiet and (b'name="disable_notification"\r\n\r\ntrue\r\n' in doc) == quiet, f"text and file, both silent={quiet}")
notify._post = keep; del os.environ["TELEGRAM_BOT_TOKEN"], os.environ["TELEGRAM_CHAT_ID"]
# without --send (or with --sample) waiting.mjs is never called and nothing is sent
for argv in [("--sample",), ("--sample", "--send"), ()]:
    called = []; run.subprocess.run = lambda *a, **k: called.append(a)
    sys.argv = ["run.py", *argv, "--out", tempfile.mkdtemp(dir=TMP.name)]; SENT.clear()
    try:
        with contextlib.redirect_stdout(io.StringIO()): rc = run.main()
    finally: run.subprocess.run = REAL
    ok(rc == 0 and not called and not SENT, f"{argv}: no block, nothing sent")
TMP.cleanup()
print(f"run.py block test: {bad} of {n} checks FAILED" if bad else f"run.py block test ok ({n} checks)")
sys.exit(1 if bad else 0)
