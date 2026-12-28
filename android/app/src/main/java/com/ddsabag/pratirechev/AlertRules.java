package com.ddsabag.pratirechev;

import java.util.Collection;
import java.util.HashSet;
import java.util.Set;

/**
 * The decisions of the saved-car alerts, kept apart from Android so CI can test them (alert-rules-test.mjs, like stl-parity for
 * SettlementMatch). Deep audit 26.11.2026 (LUCHIT_ALERTS_LITE_FIX): a register that is empty or half reloaded must never cause an alert.
 * Each method returns what to send and what to store; "unknown" means send nothing and change nothing.
 */
final class AlertRules {
    private AlertRules() {}

    static final class Recall {
        final boolean unknown, alert;
        final Set<String> seen;
        Recall(boolean unknown, boolean alert, Set<String> seen) { this.unknown = unknown; this.alert = alert; this.seen = seen; }
    }

    /**
     * A new recall is one the car never had: compared with every RECALL_ID seen on it (seen), so a list that shrinks and comes back
     * sends nothing. There is no "closed" alert. A row without a RECALL_ID makes the whole answer unknown. With no seen set yet, the
     * last answer (known, the recalls_ key of earlier versions) is the start, without an alert; with neither, this is the first check.
     */
    static Recall recalls(Set<String> seen, Set<String> known, Collection<String> ids) {
        Set<String> now = new HashSet<>();
        for (String id : ids) {
            if (id == null || id.trim().isEmpty()) return new Recall(true, false, seen);
            now.add(id.trim());
        }
        Set<String> base = seen != null ? seen : known;
        Set<String> out = new HashSet<>(now);
        if (base == null) return new Recall(false, false, out);
        out.addAll(base);
        boolean fresh = false;
        for (String id : now) if (!base.contains(id)) { fresh = true; break; }
        return new Recall(false, fresh, out);
    }

    static final class Count {
        final boolean alert;
        final int store;
        Count(boolean alert, int store) { this.alert = alert; this.store = store; }
    }

    /**
     * Ownership rows: an alert only above the highest count seen, which is what is stored, so a partial answer cannot set up a false "new owner".
     * The first rows of a car that had none (0) are the log reaching it, or a log that was half loaded the first time, and not a change of hands:
     * stored and not told, as in the page's own check (checkSaved)
     */
    static Count owners(Integer prev, int now) {
        if (prev == null || prev == 0) return new Count(false, now);
        return new Count(now > prev, Math.max(prev, now));
    }

    static final class Status {
        final boolean unknown, alert, store;
        Status(boolean unknown, boolean alert, boolean store) { this.unknown = unknown; this.alert = alert; this.store = store; }
    }

    /** The active register holds 4.2 million rows (28.12.2026), and well under that it is still being loaded */
    static final long ACTIVE_FULL = 3_700_000L;

    /**
     * The car left the active register: only after the second empty answer in a row (repeated) and only when the register itself is full
     * (registerTotal: its row count, null when that request failed). Every night it is loaded anew, and for about two minutes it is empty and
     * then half full (1,779,387 of 4,202,122): if a load ever got stuck, more than half of the saved cars would read as gone. An empty, a half
     * loaded or an unreachable register is unknown.
     */
    static Status status(boolean wasActive, boolean active, boolean repeated, Long registerTotal) {
        if (active || !wasActive) return new Status(false, false, active);
        if (!repeated) return new Status(true, false, wasActive);
        if (registerTotal == null || registerTotal < ACTIVE_FULL) return new Status(true, false, wasActive);
        return new Status(false, true, false);
    }

    /** What a licence date asks of the car: a test, the fee alone, (not known yet) the rule itself is told, or its first test */
    static final int TEST = 0, FEE = 1, RULE = 2, FIRST = 3;

    /**
     * A private car pays only the fee until its first test: three years after it went on the road, two for a car that began as a lease or a rental
     * (firstTest in index.html; Traffic Regulations 273 and 273(b2)). The page hands over the month of the first licence end that needs a test (t1,
     * "2027-09"; empty = none: a taxi, a commercial car, an older one), from registers this check does not read. Null = not handed over yet (a car
     * saved before this version): a private car no company owns is told the rule, up to two months before the third anniversary. The months are
     * year * 12 + month index (month below), road -1 when unknown.
     */
    static int licence(String t1, int end, int road, boolean priv, boolean company) {
        if (t1 != null) return end < month(t1) ? FEE : TEST;
        return priv && !company && road >= 0 && end < road + 34 ? RULE : TEST;
    }

    /**
     * The licence that is renewed with the car's first test: it follows the fee-only ones, and the register holds no test of its own yet (test: its month, -1 when
     * none; the registration day stands there as the "last test" of a car that had none). Until then "the test" of this car cannot expire (licState in index.html).
     */
    static boolean firstTest(String t1, int end, int road, int test) {
        int from = month(t1);
        return from >= 0 && end >= from && end < from + 13 && (test < 0 || road >= 0 && Math.abs(test - road) < 2);
    }

    /** What a garage has to sign before the test of an older car */
    static final int YOUNG = 0, BRAKES = 1, WHOLE = 2;

    /**
     * Counted as the ministry counts, in whole years after the year of production written in the licence (regulation 273; oldTest in index.html): from the
     * 16th year the brakes, from the 20th the whole car, and then the licence is given for half a year at a time. The year is the one the licence ends in,
     * and never one that has passed. made = 0: not known.
     */
    static int oldTest(int made, int now, int end) {
        int n = made >= 1900 ? Math.max(now, end) - made : 0;
        return n >= 20 ? WHOLE : n >= 16 ? BRAKES : YOUNG;
    }

    /** "2027-09" (or a full date) as year * 12 + month index; -1 when it is not a month */
    static int month(String ym) {
        if (ym == null || !ym.trim().matches("\\d{4}-\\d{1,2}(-.*)?")) return -1;
        String[] x = ym.trim().split("-");
        int y = Integer.parseInt(x[0]), m = Integer.parseInt(x[1]);
        return y >= 1950 && m >= 1 && m <= 12 ? y * 12 + m - 1 : -1;
    }

    /** "היום", "מחר", "בעוד יומיים", "בעוד 7 ימים", "בעוד 28 יום": as the page says it (daysWord in index.html) */
    static String inDays(long n) { return n == 0 ? "היום" : n == 1 ? "מחר" : n == 2 ? "בעוד יומיים" : "בעוד " + n + (n <= 10 ? " ימים" : " יום"); }

    /** The signature of the four change flags, or null (unknown) when the row lacks any of them */
    static String modsSig(boolean[] has, String[] vals) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < vals.length; i++) {
            if (!has[i]) return null;
            if (i > 0) b.append('|');
            b.append(vals[i] == null ? "" : vals[i]);
        }
        return b.toString();
    }

    /** A registered change: an alert only when there was an earlier signature and the new one differs */
    static boolean modsAlert(String old, String sig) { return old != null && sig != null && !old.equals(sig); }
}
