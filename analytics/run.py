#!/usr/bin/env python3
"""Weekly analytics pipeline: collect from GA4, analyse, render the dashboard, send a short brief.
  python analytics/run.py --sample            layout test with synthetic numbers, nothing is sent
  python analytics/run.py --gate --send       what the Sunday workflow runs (sends only at 08:00 Jerusalem time)
"""
import argparse, json, os, subprocess, sys
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import analyze, insights, notify, render, sample  # noqa: E402


def scheduled_at(cron, now_utc):
    """The UTC time a "M H * * D" schedule line asked for: its latest occurrence up to now (5 minutes of clock slack). GitHub starts
    scheduled runs late (20-40 minutes is normal), so the send check uses this instead of the clock. None for any other line."""
    f = (cron or "").split()
    try: t = now_utc.replace(hour=int(f[1]), minute=int(f[0]), second=0, microsecond=0)
    except (IndexError, ValueError): return None
    return t if t <= now_utc + timedelta(minutes=5) else t - timedelta(days=1)


def periods(today):
    end = today - timedelta(days=1)            # GA4 numbers for today are incomplete
    return {"start": end - timedelta(days=6), "end": end, "prev_start": end - timedelta(days=13), "prev_end": end - timedelta(days=7)}


def tag_line(waits=False):
    """The Telegram standard (24.10): the message's first line, above the Sunday block too. Always silent since 25.10 (Dudu: a bot fixes what it
    can and reports; only what needs him asks him): each anomaly names the thread that handles it, and the weekly review task takes it there.
    waits: the block lists something that waits for him, so the first line says so (each was asked for on its own, this is the weekly list)."""
    return ("🟠 לטיפול, כשנוח" if waits else "🔵 לידיעה") + " · סיכום השבוע"


def closing(flags, waits=False, complete=True):
    """The brief's last line. It speaks for the whole message, so it never says "nothing to do" under a list of what waits for him, nor when
    that list could not be read (complete False)."""
    rest = " החריגות נבדקות ומטופלות בשרשורים, ומה שיצטרך אותך יגיע בנפרד." if flags else ""
    if waits: return "👉 מה לעשות: מה שברשימה «מחכה לך» למעלה, כשנוח." + (rest or " במספרים אין מה לעשות.")
    return ("👌 לא צריך לעשות כלום." if complete else "👌 במספרים אין מה לעשות.") + rest


def brief(d, a, link, ins=None, waits=False, complete=True):
    k = {x["key"]: x for g in a["kpis"].values() for x in g}
    def c(x):
        if x["cur"] is None or not x["prev"]: return ""
        if x["fmt"] not in ("pct", "ratio") and x["prev"] < analyze.MIN_BASE: return f" (בשבוע שעבר {x['prev']:g})"   # a quiet week: no percent
        if x["fmt"] not in ("pct", "ratio") and analyze.times(x["cur"], x["prev"]): return f" ({analyze.times(x['cur'], x['prev'])} מהשבוע שעבר)"
        dlt = round(x["cur"] - x["prev"], 1) if x["fmt"] == "pct" else round((x["cur"] - x["prev"]) / x["prev"] * 100, 1)
        return f" ({'▲' if dlt > 0 else '▼'}{abs(dlt):g}{' נק׳' if x['fmt'] == 'pct' else '%'})" if dlt else ""   # no plus/minus sign: it flips inside Hebrew text
    def pc(x): return "—" if x["cur"] is None else f"{x['cur']}%"
    lines = [f"📊 לוחית, דוח שבועי {d['period']['start']} עד {d['period']['end']}", "",
             f"בדיקות רכב: {k['searches']['cur']:,}{c(k['searches'])}", f"פעילים באפליקציה בשבוע: {k['wau']['cur']:,}{c(k['wau'])}",
             f"איטיים: {pc(k['slow'])}  ביטולים: {pc(k['abort'])}  כשלים: {pc(k['fail'])}",
             f"שיתופים: {k['share']['cur']:,}{c(k['share'])}  השוואות: {k['compare']['cur']:,}{c(k['compare'])}",
             "", "ויראליות: " + f"צילומי מסך {k['shots']['cur']:,}{c(k['shots'])}" + (f", {k['ratio']['cur']:g} צילומים לכל שיתוף" if k['ratio']['cur'] is not None else ""), a["shot_insight"]]
    bv = (a.get("extra") or {}).get("brevo")
    if bv:
        L = bv.get("last"); n = bv["new"]["cur"]
        lines += ["", f"רשימת תפוצה: {bv['total']:,} מנויים [{'+' if n >= 0 else ''}{n} השבוע]" + (f" | פתיחות קמפיין אחרון: {L['open_pct']:g}%" if L and L["open_pct"] is not None else "")]
    flags = [x for x in a["anomalies"] if x["level"] in ("red", "yellow")]
    if flags:
        lines += ["", "חריגות (כל אחת עוברת לשרשור שמטפל בה):"] + [f"{'🔴' if x['level'] == 'red' else '🟡'} {x['title']} · {x.get('owner') or 'דשבורד LIVE'}" for x in flags[:4]]
    else:
        lines += ["", "אין חריגות."]
    if ins and ins["lines"]:
        lines += ["", "תובנות:"] + ins["lines"]
    if a["recommendations"]: lines += ["", "המלצות:"] + [f"{i}. {r}" for i, r in enumerate(a["recommendations"], 1)]
    lines += ["", closing(flags, waits, complete)]
    if link: lines += ["", link]
    return "\n".join(lines)


def sunday_block(out):
    """The "מחכה לך" block for the top of the brief, from .github/scripts/waiting.mjs (plain text, at most 1,800 characters): what waits for
    Dudu and one line on the week's problems. Returns (block, waits, complete): waits = something is on the list, complete = every source of
    the list was read (a source that was not has a ⚠️ line). Any failure gives one line; the numbers are never touched."""
    path = os.path.join(out, "waiting.txt")
    try:
        if os.path.exists(path): os.remove(path)   # never a stale block from an earlier run
        p = subprocess.run(["node", os.path.join(os.path.dirname(HERE), ".github", "scripts", "waiting.mjs"), path], timeout=120, capture_output=True)
        if p.returncode: raise RuntimeError("exit code")
        head = open(path, encoding="utf-8").read().strip()
        if not head: raise ValueError("empty")
        return head, head.startswith("⏳ מחכה לך ("), not any(ln.startswith("⚠️") for ln in head.split("\n"))
    except Exception as e:
        print("waiting block skipped:", type(e).__name__)   # the public log gets no text and no numbers
        return "⚠️ הרשימה «מחכה לך» לא נבנתה השבוע (הדוח עצמו תקין).", False, False


def u16(s): return len(s.encode("utf-16-le")) // 2   # Telegram counts a message's length in UTF-16 units


def with_block(head, text, limit=4000):
    """head + blank line + text, the head cut at a line end so the whole stays under Telegram's 4096; the brief is never cut."""
    room = limit - u16(text) - 2
    if u16(head) <= room: return head + "\n\n" + text
    keep = []
    for ln in head.split("\n"):
        if u16("\n".join(keep + [ln, "…"])) > room: break
        keep.append(ln)
    return "\n".join(keep + ["…"]) + "\n\n" + text if keep else text


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sample", nargs="?", const="busy", help="use synthetic data: busy or incident")
    ap.add_argument("--send", action="store_true"); ap.add_argument("--gate", action="store_true", help="exit quietly unless it is Sunday 08:00 in Jerusalem")
    ap.add_argument("--out", default=os.path.join(HERE, "out")); a_ = ap.parse_args()
    cfg = json.load(open(os.path.join(HERE, "config.json"), encoding="utf-8"))
    tz = ZoneInfo(cfg["timezone"]); now = datetime.now(tz)
    # the Sunday workflow has two lines (UTC+2/UTC+3); exactly one of them is 08:xx in Jerusalem, whenever GitHub starts it
    sch = scheduled_at(os.environ.get("SCHEDULE"), datetime.now(timezone.utc))
    when = sch.astimezone(tz) if sch else now
    if a_.gate and not (when.weekday() == 6 and when.hour == cfg["send_hour_local"]):
        print(f"not the send time ({when:%A %H:%M} {cfg['timezone']}{', scheduled' if sch else ''}), nothing to do"); return 0
    per = periods(when.date())
    if a_.sample: data = sample.make(per, a_.sample)
    else:
        import ga
        data = ga.collect(per, cfg)
    if a_.sample: extra = sample.extras(a_.sample)
    else:
        import sources
        extra, more = sources.collect_all(per, cfg); data.setdefault("notes", []).extend(more)
    res = analyze.analyze(data, cfg, extra)
    ins = insights.build(data, extra)
    os.makedirs(a_.out, exist_ok=True)
    name = f"luchit-weekly-{per['end'].isoformat()}"
    html_path = os.path.join(a_.out, name + ".html")
    open(html_path, "w", encoding="utf-8").write(render.page(data, res))
    json.dump({"insights": ins, "data": data, "analysis": {k: v for k, v in res.items() if k != "daily"}}, open(os.path.join(a_.out, name + ".json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1, default=str)
    link = (f"{os.environ['GITHUB_SERVER_URL']}/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{os.environ['GITHUB_RUN_ID']}" if os.environ.get("GITHUB_RUN_ID") else "")
    link = ("הדשבורד המלא בקובץ המצורף, ובהרצה: " + link) if link else ""
    text = brief(data, res, link)
    if os.environ.get("GITHUB_RUN_ID"): print("report built:", html_path, "| status:", res["status"])   # the public job log gets no numbers
    else: print(text); print("\nreport:", html_path, "| status:", res["status"])
    if a_.send and not a_.sample:
        head, waits, complete = sunday_block(a_.out)
        try: text = tag_line(waits) + "\n" + with_block(head, brief(data, res, link, waits=waits, complete=complete))
        except Exception: text = tag_line() + "\n" + brief(data, res, link, complete=False)   # never let the block cost the brief
        sent, errs = notify.send_all(f"לוחית, דוח שבועי {per['end']}", text, html_path, silent=True)
        print("sent via:", sent or "nothing (no channel configured)")
        for e in errs: print("delivery error:", e)
        # the "mark" job then sets the router's hb.summaryAt, which alert-daily looks for on Monday (nothing is held for Sunday since 25.12.2026)
        if sent and os.environ.get("GITHUB_OUTPUT"):
            try:
                with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f: f.write("sent=1\n")
            except OSError as e: print("summary mark output not written:", type(e).__name__)
        if not sent: return 1   # nothing delivered (no channel or every channel failed): make the run red instead of quietly green
    return 0


if __name__ == "__main__":
    sys.exit(main())
