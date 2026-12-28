package com.ddsabag.pratirechev;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/**
 * Once a day, checks the saved cars: a new open recall, a test that expires soon (60 days ahead when the renewal needs time: an open
 * recall or a brake check; then 30 and 7 days ahead), a service or a document that is due, becomes a notification. Alerts go out in the
 * daytime only and not on Shabbat (see quiet), at most 2 a day and 4 a week (see budget), 20 cars a day in turn. The saved list is handed over by the page (localStorage is not readable here).
 * Only the public Ministry of Transport API is called with a plate. The settlements list (luchit.app/settlements.json) is read
 * as a whole and matched on the phone, so no car detail leaves the phone for it.
 */
public class SavedCheckWorker extends Worker {
    static final String PREFS = "saved_alerts";
    static final String CHANNEL = "saved_cars";
    private static final String WORK = "saved-check";
    private static final String API = "https://data.gov.il/api/3/action/datastore_search";
    private static final String RECALLS = "36bf1404-0be4-49d2-82dc-2f1ead4a8b93";
    private static final String ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3";
    private static final String OWNERS = "bb2355dc-9ec7-4f06-9c3f-3344672171da";
    private static final String SETTLEMENTS = "https://luchit.app/settlements.json";
    private static final int LIC_LAG = 3, LIC_NEAR = 30, LIC_FRESH = 30;   // the licence rule of licState in index.html
    private List<SettlementMatch.Entry> settlements;   // read once per run, on the first car that needs it

    public SavedCheckWorker(@NonNull Context c, @NonNull WorkerParameters p) {
        super(c, p);
    }

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean enabled(Context c) {
        return prefs(c).getBoolean("enabled", true);
    }

    /** The phone shows this app's alerts: the permission (or the app's switch in the phone's settings), and the switch of the channel itself */
    static boolean allowed(Context c) {
        if (!NotificationManagerCompat.from(c).areNotificationsEnabled()) return false;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel ch = nm == null ? null : nm.getNotificationChannel(CHANNEL);
        return ch == null || ch.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    /**
     * Runs every 8 hours while alerts are on and at least one car is saved; each run outside the sending hours ends at once, and the checks
     * themselves run once a day. A daily period drifts later with every delayed run until it lands at night, where no alert may be sent:
     * with 8 hours, one run in every day falls inside the sending hours.
     */
    static void schedule(Context c) {
        WorkManager wm = WorkManager.getInstance(c);
        String saved = prefs(c).getString("saved", "[]");
        if (!enabled(c) || "[]".equals(saved)) {
            wm.cancelUniqueWork(WORK);
            return;
        }
        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(SavedCheckWorker.class, 8, TimeUnit.HOURS)
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setInitialDelay(msUntilMorning(), TimeUnit.MILLISECONDS)
                .build();
        wm.enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.UPDATE, req);   // UPDATE: a phone that had the daily period takes the new one
    }

    /** First run at about 10:00 local time */
    private static long msUntilMorning() {
        Calendar t = Calendar.getInstance();
        t.set(Calendar.HOUR_OF_DAY, 10);
        t.set(Calendar.MINUTE, 0);
        t.set(Calendar.SECOND, 0);
        long d = t.getTimeInMillis() - System.currentTimeMillis();
        if (d < TimeUnit.HOURS.toMillis(1)) d += TimeUnit.DAYS.toMillis(1);
        return d;
    }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        // alerts the phone does not show are not looked for either: the saved plates are asked about only while they work, as privacy.html says, and
        // nothing is written down as told that was never seen
        if (!enabled(c) || !allowed(c) || quiet()) return Result.success();
        SharedPreferences p = prefs(c);
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        if (today.equals(p.getString("last_run", ""))) return Result.success();   // the checks run once a day
        p.edit().putString("last_run", today).apply();
        try {
            JSONArray saved = new JSONArray(p.getString("saved", "[]"));
            // 20 cars a run, in turn: the next run starts where this one stopped. The list is newest first, so a fixed first 20 left the
            // oldest cars out for good; now with more than 20 cars with alerts each one is still checked, once every few days (the page's
            // alerts screen says so). With 20 or fewer every car is checked every day, in the same order as before.
            int n = saved.length(), start = n > 0 ? Math.max(0, p.getInt("next_car", 0)) % n : 0, checked = 0, i = 0;
            for (; i < n && checked < 20; i++) {
                JSONObject car = saved.getJSONObject((start + i) % n);
                String plate = car.optString("plate");
                if (plate.isEmpty() || !car.optBoolean("alerts", true)) continue;
                checked++;
                String name = car.optString("title", "");
                JSONObject pr = car.optJSONObject("prefs");
                // the order is the order of importance when the day's or the week's budget runs out; the recall check comes before the
                // test, which names an open recall it recorded
                if (on(pr, "recall")) {
                    try {
                        checkRecalls(c, p, plate, name);
                    } catch (Exception ignored) {
                    }
                }
                if (on(pr, "test")) {
                    try {
                        checkTest(c, p, plate, name, car.isNull("t1") ? null : car.optString("t1"));
                    } catch (Exception ignored) {
                    }
                }
                if (on(pr, "service")) {
                    try {
                        checkService(c, p, plate, name, car.optString("svcDue", ""));
                    } catch (Exception ignored) {
                    }
                }
                if (on(pr, "docs")) {
                    try {
                        checkDocs(c, p, plate, name, car.optJSONArray("docs"));
                    } catch (Exception ignored) {
                    }
                }
                // new owner, left-the-road and registered-change alerts belong to the paid plans; the page marks each car
                if (car.optBoolean("ext", true)) {
                    if (on(pr, "owner")) {
                        try {
                            checkOwners(c, p, plate, name);
                        } catch (Exception ignored) {
                        }
                    }
                    if (on(pr, "status")) {
                        try {
                            checkStatus(c, p, plate, name);
                        } catch (Exception ignored) {
                        }
                        try {
                            checkMods(c, p, plate, name);
                        } catch (Exception ignored) {
                        }
                    }
                    if (on(pr, "settlement")) {
                        try {
                            checkSettlements(c, p, plate, name, car.optJSONObject("stlCar"));
                        } catch (Exception ignored) {
                        }
                    }
                }
            }
            p.edit().putInt("next_car", n > 0 ? (start + i) % n : 0).apply();
        } catch (Exception e) {
            return Result.retry();
        }
        return Result.success();
    }

    /**
     * Service reminder from the date the page computed out of the service log (the log itself stays on the phone):
     * a month before, a week before and a week after. Each stage once per due date.
     */
    private void checkService(Context c, SharedPreferences p, String plate, String name, String due) throws Exception {
        if (!budget(c)) return;
        if (due == null || due.length() < 10) return;
        Date end = new SimpleDateFormat("yyyy-MM-dd", Locale.US).parse(due.substring(0, 10));
        if (end == null) return;
        long days = Math.round((end.getTime() - startOfToday()) / 86400000.0);   // rounded like checkTest: a 23-hour DST day is still a day
        int stage;
        if (days <= -7 && days >= -14) stage = -7;
        else if (days >= 0 && days <= 7) stage = 7;
        else if (days > 7 && days <= 30) stage = 30;
        else return;
        String key = "svc_" + plate, mark = due.substring(0, 10) + "|" + stage;
        Set<String> sent = new HashSet<>(p.getStringSet(key, new HashSet<>()));
        if (sent.contains(mark)) return;
        String when = new SimpleDateFormat("dd/MM/yyyy", Locale.US).format(end);
        String what, text;
        if (stage == 30) {
            what = "טיפול בעוד כחודש";
            text = "מועד הטיפול הבא לפי תיק הרכב: " + when + ". כדאי לתאם מראש.";
        } else if (stage == 7) {
            what = "טיפול " + AlertRules.inDays(days);
            text = "מועד הטיפול הבא לפי תיק הרכב: " + when + ".";
        } else {
            what = "הטיפול מתעכב";
            text = "עבר שבוע מהמועד המשוער לטיפול (" + when + "). אם הטיפול כבר נעשה, כדאי לרשום אותו בתיק הרכב.";
        }
        notify(c, plate, "svc", ("svc" + plate).hashCode(), title(what, plate, name), text(text, plate, name));
        sent.add(mark);
        p.edit().putStringSet(key, sent).apply();
    }

    /**
     * The ministry's list by plate: a car is in it only when half a year has passed since the importer's letter and the repair was not reported, so
     * the alert says that and what it stops (openRecallWhy in index.html), not "a new recall".
     */
    private void checkRecalls(Context c, SharedPreferences p, String plate, String name) throws Exception {
        if (!budget(c)) return;
        JSONArray rows = query(RECALLS, "MISPAR_RECHEV", plate);
        List<String> ids = new ArrayList<>();
        Set<String> now = new HashSet<>();
        boolean safety = false;   // a service campaign ("קמפיין שרות טכני") stops nothing
        for (int i = 0; i < rows.length(); i++) {
            JSONObject r = rows.getJSONObject(i);
            String id = r.optString("RECALL_ID", "").trim();
            ids.add(id);
            if (!id.isEmpty()) now.add(id);
            if (!r.optString("SUG_RECALL", "").contains("קמפיין")) safety = true;
        }
        String key = "recalls_" + plate, seenKey = "recalls_seen_" + plate;
        // every later answer is compared with the first one, so an empty first answer counts only when the list itself has rows (it answers 0 for every car while it is reloaded)
        if (now.isEmpty() && !p.contains(key) && !p.contains(seenKey) && !hasRows(RECALLS)) return;
        // the first check only records what is already known, so saving a car never triggers an alert (AlertRules.recalls)
        Set<String> known = p.contains(key) ? new HashSet<>(p.getStringSet(key, new HashSet<>())) : null;
        Set<String> seen = p.contains(seenKey) ? new HashSet<>(p.getStringSet(seenKey, new HashSet<>())) : null;
        AlertRules.Recall r = AlertRules.recalls(seen, known, ids);
        if (r.unknown) return;   // a row without RECALL_ID: the answer is not trusted, nothing is sent or stored
        if (!now.isEmpty()) p.edit().remove("miss_" + key).apply();
        if (r.alert) {
            notify(c, plate, "recall", ("recall" + plate).hashCode(),
                    title("ריקול שלא תוקן", plate, name),
                    text("עברה יותר מחצי שנה מהמכתב של היבואן והתיקון לא דווח."
                            + (safety ? " עד שהריקול יתוקן, משרד התחבורה יכול לחסום טסט, חידוש רישיון והעברת בעלות." : "")
                            + " כדאי לתאם תיקון אצל היבואן, בדרך כלל ללא עלות.", plate, name));
        }
        // recalls_ keeps the last answer for checkTest; an empty answer for a car that had recalls replaces it only when it repeats
        boolean hold = known != null && !known.isEmpty() && now.isEmpty() && !repeated(p, key);
        SharedPreferences.Editor e = p.edit().putStringSet(seenKey, r.seen);
        if (!hold) e.putStringSet(key, now);
        e.apply();
    }

    /** A new row in the ownership log means the car changed hands (the log is monthly); the stored count is the highest seen (AlertRules.owners) */
    private void checkOwners(Context c, SharedPreferences p, String plate, String name) throws Exception {
        if (!budget(c)) return;
        int now = query(OWNERS, "mispar_rechev", plate).length();
        String key = "owners_" + plate;
        if (now == 0 && (p.getInt(key, 0) > 0 || !p.contains(key) && !hasRows(OWNERS))) return;   // an empty answer for a car that had owners is a register hiccup, not a change; an empty first one counts only when the log itself has rows
        AlertRules.Count r = AlertRules.owners(p.contains(key) ? p.getInt(key, 0) : null, now);
        if (r.alert) {
            notify(c, plate, "owner", ("owner" + plate).hashCode(),
                    title("בעלות חדשה", plate, name),
                    text("במאגר נרשמה לרכב בעלות חדשה.", plate, name));
        }
        p.edit().putInt(key, r.store).apply();
    }

    /**
     * A car that was active and is no longer in the active register. This check reads only that register, so it cannot tell a car off the
     * road from one registered as inactive (the page reads the car's own register and says which): the alert says what the register shows.
     * Sent only after the second empty answer in a row, and only when the register itself is full (AlertRules.status).
     */
    private void checkStatus(Context c, SharedPreferences p, String plate, String name) throws Exception {
        if (!budget(c)) return;
        boolean active = query(ACTIVE, "mispar_rechev", plate).length() > 0;
        String key = "active_" + plate;
        boolean was = p.getBoolean(key, false);
        if (active) p.edit().remove("miss_" + key).apply();
        boolean rep = was && !active && repeated(p, key);
        AlertRules.Status s = AlertRules.status(was, active, rep, rep ? registerTotal(ACTIVE) : null);
        if (s.unknown) return;   // the first empty answer, or an empty, half loaded or unreachable register: unknown
        if (s.alert) {
            notify(c, plate, "status", ("status" + plate).hashCode(),
                    title("לא במאגר הרכבים הפעילים", plate, name),
                    text("ייתכן שהרכב ירד מהכביש, וייתכן שנרשם כלא פעיל. מה שרשום עכשיו מופיע בדוח הרכב.", plate, name));
        }
        p.edit().putBoolean(key, s.store).apply();
    }

    /**
     * The licence date from the active register, judged like licState in index.html: whole days, rounded (the spring clock change
     * makes one day 23 hours long, and flooring said "פג היום" a day early), the expiry day itself still valid. The register is rebuilt
     * nightly and a renewal reaches it a day or two late, so "expired" is not sent while the page shows amber: in the first LIC_LAG days
     * after the expiry, or while the last test is from LIC_NEAR days before the expiry on (a test that has not become a renewal) and at
     * most LIC_FRESH days old. It is tried for a week from the first day the page shows red, and names such a test when there is one.
     */
    private void checkTest(Context c, SharedPreferences p, String plate, String name, String t1) throws Exception {
        if (!budget(c)) return;
        JSONArray rows = query(ACTIVE, "mispar_rechev", plate);
        if (rows.length() == 0) return;
        JSONObject r = rows.getJSONObject(0);
        String tokef = r.optString("tokef_dt", "");
        Date end = day(tokef);
        if (end == null) return;
        long days = Math.round((end.getTime() - startOfToday()) / 86400000.0);
        Set<String> recalls = p.getStringSet("recalls_" + plate, new HashSet<>());
        boolean recall = !recalls.isEmpty(), old = ageAt(r, end) >= 15 * 12;
        if (days > (recall || old ? 60 : 30)) return;
        Date test = day(r.optString("mivchan_acharon_dt", ""));
        boolean near = test != null && !test.before(shift(end, -LIC_NEAR));
        if (days < 0) {
            if (days >= -LIC_LAG || near && !test.before(shift(new Date(startOfToday()), -LIC_FRESH))) return;   // amber on the page
            long red = near ? Math.max(LIC_LAG + 1, Math.round((test.getTime() - end.getTime()) / 86400000.0) + LIC_FRESH + 1) : LIC_LAG + 1;
            if (-days > red + 6) return;   // a week of daily tries from the first red day
        }
        int stage = days < 0 ? -1 : days <= 7 ? 7 : days <= 30 ? 30 : 60;
        String key = "test_" + plate;
        String mark = tokef.substring(0, 10) + "|" + stage;
        if (mark.equals(p.getString(key, ""))) return;
        SimpleDateFormat dm = new SimpleDateFormat("dd/MM/yyyy", Locale.US);
        String when = dm.format(end);
        String own = r.optString("baalut", "");
        boolean fleet = own.contains("ליסינג") || own.contains("השכרה");
        int kind = days < 0 && near ? AlertRules.TEST : AlertRules.licence(t1, AlertRules.month(tokef), AlertRules.month(r.optString("moed_aliya_lakvish", "")),
                "P".equalsIgnoreCase(r.optString("sug_degem", "").trim()), fleet);
        if (kind == AlertRules.TEST && !near && AlertRules.firstTest(t1, AlertRules.month(tokef), AlertRules.month(r.optString("moed_aliya_lakvish", "")), test == null ? -1 : AlertRules.month(r.optString("mivchan_acharon_dt", "")))) kind = AlertRules.FIRST;
        String what = kind == AlertRules.TEST ? "הטסט" : "הרישיון";   // before the first test only the licence ends, as on the car's page
        boolean shown;
        if (days < 0) {
            shown = notify(c, plate, "test", ("test" + plate).hashCode(),
                    title(what + " פג", plate, name),
                    text("לפי מאגר משרד התחבורה, תוקף הרישיון הסתיים ב-" + when + "."
                            + (near ? " במאגר רשום טסט מ-" + dm.format(test) + ", אבל הרישיון לא חודש בו." : "")
                            + " נסיעה בלי רישיון בתוקף עלולה לסכן את הביטוח ולגרור קנס.", plate, name));
        } else {
            shown = notify(c, plate, "test", ("test" + plate).hashCode(),
                    title(what + " פג " + AlertRules.inDays(days), plate, name),
                    text("תוקף הרישיון עד " + when + ". " + renewal(kind, fleet, recall, old, stage), plate, name));
        }
        if (shown) p.edit().putString(key, mark).apply();   // a reminder the phone did not show (weekly budget, notifications off) is tried again the next day
    }

    /**
     * What this car's renewal needs, by the transport ministry's rules (gov.il "חידוש רישיון רכב"): the fee and then the test (no station takes a car
     * before its fee was paid), up to 60 days before the expiry; a private car before its first test pays the fee alone (kind, AlertRules.licence, and firstTest for the one after them); a car of 15 years or more needs
     * a brake check at an authorised garage before the test; an open safety recall blocks the renewal. The register may still list a recall that
     * was fixed and not yet reported, so the text says how to settle that.
     */
    static String renewal(int kind, boolean fleet, boolean recall, boolean old, int stage) {
        boolean feeOnly = kind == AlertRules.FEE || kind == AlertRules.RULE, first = kind == AlertRules.FIRST;
        StringBuilder t = new StringBuilder();
        if (recall) t.append("לפי משרד התחבורה יש ברכב ריקול שלא תוקן, ועד שיתוקן המשרד יכול לחסום את חידוש הרישיון. אם כבר תוקן, כדאי לוודא שהיבואן דיווח למשרד. ");
        if (fleet) t.append("ברכב ליסינג או השכרה החידוש בדרך כלל באחריות החברה, כדאי לוודא מולה. ");
        else if (kind == AlertRules.FEE) t.append("השנה לא נדרש טסט, רק תשלום האגרה. ");
        else if (kind == AlertRules.RULE) t.append("ברכב פרטי חדש אין טסט בשלוש השנים הראשונות (בשנתיים, אם היה רכב ליסינג או השכרה), ומשלמים רק את האגרה. ");
        else if (old) t.append("לרכב בן 15 ומעלה נדרשת לפני הטסט בדיקת בלמים במוסך מורשה. ");
        if (!fleet && first && stage == 60) t.append("הפעם נדרש גם הטסט הראשון. ");
        if (!fleet && !feeOnly && stage != 60) t.append(first ? "כדאי לחדש מראש: תשלום האגרה, ואז הטסט הראשון." : "כדאי לחדש מראש: תשלום האגרה, ואז טסט.");
        if (stage == 60) t.append(feeOnly ? "אפשר לשלם את האגרה כבר עכשיו, החל מ-60 יום לפני תום התוקף." : "אפשר לחדש כבר עכשיו: התשלום והטסט אפשריים החל מ-60 יום לפני תום התוקף.");
        return t.toString().trim();
    }

    /** The car's age in whole months on day d, from its first registration (moed_aliya_lakvish, "2023-11"), else its production year; -1 when unknown */
    static int ageAt(JSONObject r, Date d) {
        Calendar at = Calendar.getInstance();
        at.setTime(d);
        int months = at.get(Calendar.YEAR) * 12 + at.get(Calendar.MONTH);
        String m = r.optString("moed_aliya_lakvish", "").trim();
        try {
            String[] ym = m.split("-");
            if (ym.length >= 2) return months - (Integer.parseInt(ym[0].trim()) * 12 + Integer.parseInt(ym[1].trim()) - 1);
        } catch (NumberFormatException ignored) {
        }
        int y = r.optInt("shnat_yitzur", 0);
        return y >= 1950 ? months - y * 12 : -1;
    }

    /**
     * No alert at night or on Shabbat: alerts go out from 9:00 to 21:00, on Friday until 14:00, and not on Saturday. A run in those hours
     * ends at once; the next run inside the hours sends what is due (every stage has a range of days, so a skipped day loses nothing).
     */
    static boolean quiet() {
        Calendar now = Calendar.getInstance();
        int h = now.get(Calendar.HOUR_OF_DAY), d = now.get(Calendar.DAY_OF_WEEK);
        return h < 9 || h >= 21 || d == Calendar.SATURDAY || d == Calendar.FRIDAY && h >= 14;
    }

    /** d moved by n calendar days; a clock change in between does not move it off midnight */
    private static Date shift(Date d, int n) {
        Calendar cal = Calendar.getInstance();
        cal.setTime(d);
        cal.add(Calendar.DAY_OF_YEAR, n);
        return cal.getTime();
    }

    /** A register date at local midnight, or null for an empty, zero ("0000-00-00"), pre-1950 or impossible one (toDate in index.html) */
    private static Date day(String s) {
        if (s == null || s.length() < 10) return null;
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            f.setLenient(false);
            Date d = f.parse(s.substring(0, 10));
            return d != null && Integer.parseInt(s.substring(0, 4)) >= 1950 ? d : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** Vehicle-file documents with an expiry date (insurance, licences): a month before, a week before, on the day and a few days after */
    private void checkDocs(Context c, SharedPreferences p, String plate, String name, JSONArray docs) throws Exception {
        if (docs == null || docs.length() == 0) return;
        Set<String> sent = new HashSet<>(p.getStringSet("docs_" + plate, new HashSet<>()));
        boolean dirty = false;
        for (int i = 0; i < docs.length(); i++) {
            if (!budget(c)) break;
            JSONObject d = docs.getJSONObject(i);
            String exp = d.optString("exp", ""), cat = d.optString("cat", "מסמך");
            if (exp.length() < 10) continue;
            Date end = new SimpleDateFormat("yyyy-MM-dd", Locale.US).parse(exp.substring(0, 10));
            if (end == null) continue;
            long days = Math.round((end.getTime() - startOfToday()) / 86400000.0);   // rounded like checkTest: a 23-hour DST day is still a day
            int stage;
            if (days < 0 && days >= -3) stage = -1;
            else if (days == 0) stage = 0;
            else if (days > 0 && days <= 7) stage = 7;
            else if (days > 7 && days <= 30) stage = 30;
            else continue;
            String mark = cat + "|" + exp.substring(0, 10) + "|" + stage;
            if (sent.contains(mark)) continue;
            String when = new SimpleDateFormat("dd/MM/yyyy", Locale.US).format(end);
            String text = "התוקף שנרשם בתיק הרכב: " + when + (stage == -1 ? ". כדאי לחדש בהקדם." : ". כדאי לחדש מראש.");
            notify(c, plate, "doc", ("doc" + plate + cat).hashCode(),
                    title(cat + " פג" + (stage == -1 ? "" : " " + AlertRules.inDays(days)), plate, name), text(text, plate, name));
            sent.add(mark);
            dirty = true;
        }
        if (dirty) p.edit().putStringSet("docs_" + plate, sent).apply();
    }

    /** Structure, colour or gas-conversion flags changed in the register since the last check */
    private void checkMods(Context c, SharedPreferences p, String plate, String name) throws Exception {
        if (!budget(c)) return;
        JSONArray rows = query(ACTIVE, "mispar_rechev", plate);
        if (rows.length() == 0) return;
        JSONObject r = rows.getJSONObject(0);
        String[] f = {"shinui_mivne_ind", "gapam_ind", "shnui_zeva_ind", "shinui_zmig_ind"};
        boolean[] has = new boolean[f.length];
        String[] vals = new String[f.length];
        for (int i = 0; i < f.length; i++) { has[i] = r.has(f[i]); vals[i] = r.optString(f[i], ""); }
        String sig = AlertRules.modsSig(has, vals);
        if (sig == null) return;   // a field missing from the row (a renamed column): unknown, nothing is sent or stored
        String key = "mods_" + plate;
        String old = p.getString(key, null);
        if (AlertRules.modsAlert(old, sig)) {
            notify(c, plate, "mods", ("mods" + plate).hashCode(),
                    title("נרשם שינוי ברכב", plate, name),
                    text("במאגר נרשם שינוי במבנה, בצבע, בגפ״מ או בצמיגים.", plate, name));
        }
        p.edit().putString(key, sig).apply();
    }

    /**
     * A settlement the weekly review added, or widened, that may apply to the car (the same match as the car's page, on the page's
     * summary of the car). Like recalls, the first check only records what already applies, so saving a car never triggers an alert.
     */
    private void checkSettlements(Context c, SharedPreferences p, String plate, String name, JSONObject car) throws Exception {
        if (car == null || !budget(c)) return;
        if (settlements == null) {
            settlements = Collections.emptyList();   // a list that failed to load is not asked for again by the next car in this run
            settlements = SettlementMatch.compile(new JSONObject(fetch(SETTLEMENTS)).optJSONArray("items"));
        }
        if (settlements.isEmpty()) return;   // an empty or unreadable list says nothing about the car
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        List<SettlementMatch.Entry> hits = SettlementMatch.match(settlements, car, today, Calendar.getInstance().get(Calendar.YEAR));
        String key = "stl_" + plate;
        Set<String> seen = new HashSet<>(p.getStringSet(key, new HashSet<>()));
        if (p.contains(key)) {
            SettlementMatch.Entry first = null;
            int fresh = 0, courts = 0;
            for (SettlementMatch.Entry e : hits) {
                if (seen.contains(e.id)) continue;
                if (first == null) first = e;
                fresh++;
                if (e.court) courts++;
            }
            if (first != null) {
                notify(c, plate, "stl", ("stl" + plate).hashCode(),
                        title("ייתכן שמגיעה הטבה", plate, name),
                        text((fresh == 1 ? (courts == 1 ? "ניתן פסק דין, וייתכן שהוא חל על הרכב: " : "נוסף הסדר פשרה, וייתכן שהוא חל על הרכב: ")
                                : courts > 0 ? "נוספו " + fresh + " הטבות, וייתכן שהן מגיעות לרכב, ביניהן: "
                                : "נוספו " + fresh + " הסדרי פשרה, וייתכן שהם חלים על הרכב, ביניהם: ")
                                + first.title + ". הפרטים בדף הרכב.", plate, name));
            }
        }
        // every id that ever applied stays known, so an entry that drops out for a while and comes back does not alert twice
        for (SettlementMatch.Entry e : hits) seen.add(e.id);
        p.edit().putStringSet(key, seen).apply();
    }

    private static boolean on(JSONObject prefs, String kind) {
        return prefs == null || prefs.optBoolean(kind, true);
    }

    /** At most 2 notifications a day and 4 in any 7 days, so the phone is never flooded; skipped checks run again the next day */
    private static boolean budget(Context c) {
        SharedPreferences p = prefs(c);
        long now = System.currentTimeMillis(), week = TimeUnit.DAYS.toMillis(7), today = startOfToday(), n = 0, d = 0;
        for (String t : p.getString("sent_log", "").split(",")) {
            try {
                long at = Long.parseLong(t);
                if (now - at < week) n++;
                if (at >= today) d++;
            } catch (NumberFormatException ignored) {
            }
        }
        return n < 4 && d < 2;
    }

    /** Anonymous usage count (the kind of alert only, never the plate), kept off when the owner switched usage statistics off in the app */
    static void logUsage(Context c, String name, String kind) {
        try {
            if (!c.getSharedPreferences("analytics", Context.MODE_PRIVATE).getBoolean("on", true)) return;
            android.os.Bundle b = new android.os.Bundle();
            b.putString("kind", kind);
            com.google.firebase.analytics.FirebaseAnalytics.getInstance(c).logEvent(name, b);
        } catch (Throwable ignored) {
            // analytics must never break an alert
        }
    }

    private static void logSent(Context c) {
        SharedPreferences p = prefs(c);
        long now = System.currentTimeMillis(), week = TimeUnit.DAYS.toMillis(7);
        StringBuilder sb = new StringBuilder();
        for (String t : p.getString("sent_log", "").split(",")) {
            try {
                if (now - Long.parseLong(t) < week) sb.append(t).append(',');
            } catch (NumberFormatException ignored) {
            }
        }
        sb.append(now);
        p.edit().putString("sent_log", sb.toString()).apply();
    }

    private static long startOfToday() {
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    /** Plate columns are numeric in some datasets and text in others, so both are tried */
    /** True when the same empty answer was already seen on the previous run (the counter is cleared by the caller's normal path) */
    private static boolean repeated(SharedPreferences p, String key) {
        int miss = p.getInt("miss_" + key, 0) + 1;
        p.edit().putInt("miss_" + key, miss < 2 ? miss : 0).apply();
        return miss >= 2;
    }

    /** The register itself holds rows now (false also when it did not say) */
    private static boolean hasRows(String resource) {
        Long total = registerTotal(resource);
        return total != null && total > 0;
    }

    /** The register's own row count (limit=0, no filter), or null when the request failed: an empty register is not news about one car */
    private static Long registerTotal(String resource) {
        try {
            JSONObject j = new JSONObject(fetch(API + "?resource_id=" + resource + "&limit=0"));
            if (!j.optBoolean("success")) return null;
            return j.getJSONObject("result").optLong("total", 0);
        } catch (Exception e) {
            return null;
        }
    }

    private static JSONArray query(String resource, String field, String plate) throws Exception {
        Exception last = null;
        boolean ok = false;
        for (Object v : new Object[]{Long.parseLong(plate), plate}) {
            try {
                JSONObject f = new JSONObject().put(field, v);
                String url = API + "?resource_id=" + resource + "&limit=100&filters=" + URLEncoder.encode(f.toString(), "UTF-8");
                JSONObject j = new JSONObject(fetch(url));
                if (!j.optBoolean("success")) throw new Exception("api error");
                ok = true;
                JSONArray r = j.getJSONObject("result").getJSONArray("records");
                if (r.length() > 0) return r;
            } catch (Exception e) {
                last = e;
            }
        }
        if (!ok && last != null) throw last;
        return new JSONArray();
    }

    private static String fetch(String url) throws Exception {
        HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
        con.setConnectTimeout(15000);
        con.setReadTimeout(20000);
        con.setRequestProperty("Accept", "application/json");
        try (InputStream in = con.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } finally {
            con.disconnect();
        }
    }

    /** What happened, then to which car: by its nickname or model, and by its number only when it has neither */
    static String title(String what, String plate, String name) {
        return what + ": " + (name.isEmpty() ? fmtPlate(plate) : name);
    }

    /** The number stands in the text, since two saved cars can be the same model */
    static String text(String text, String plate, String name) {
        return name.isEmpty() ? text : "רכב " + fmtPlate(plate) + ". " + text;
    }

    static String fmtPlate(String p) {
        if (p.length() == 7) return p.substring(0, 2) + "-" + p.substring(2, 5) + "-" + p.substring(5);
        if (p.length() == 8) return p.substring(0, 3) + "-" + p.substring(3, 5) + "-" + p.substring(5);
        return p;
    }

    static void ensureChannel(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) {   // a channel that is there keeps what its owner chose for it, and takes only the name and the line
            NotificationChannel ch = new NotificationChannel(CHANNEL, "הרכבים שלי", NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("טסט, ריקולים, טיפולים ותוקף מסמכים של הרכבים ששמרתם");
            nm.createNotificationChannel(ch);
        }
    }

    /** Posts the notification; false when it was not shown (weekly budget spent, notifications blocked or not allowed) */
    private static boolean notify(Context c, String plate, String kind, int id, String title, String text) {
        ensureChannel(c);
        Intent open = new Intent(c, MainActivity.class)
                .setData(Uri.parse("luchit://plate/" + plate))
                .putExtra("plate", plate)
                .putExtra("nkind", kind)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_notify)
                .setColor(0xFFFFC400)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setContentIntent(pi)
                .setAutoCancel(true)
                // on a locked screen: no plate and no nickname, only that a saved car has news
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(new NotificationCompat.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_notify).setColor(0xFFFFC400)
                        .setContentTitle("עדכון לרכב שמור").setContentText("הפרטים באפליקציה").build());
        if (!budget(c) || !allowed(c)) return false;   // at most 4 a week, and a blocked notification does not spend the budget
        try {
            NotificationManagerCompat.from(c).notify(id, b.build());
            logSent(c);
            logUsage(c, "notif_sent", kind);
            return true;
        } catch (SecurityException ignored) {
            // notifications were not allowed
            return false;
        }
    }
}
