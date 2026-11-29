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

    /** Ownership rows: an alert only above the highest count seen, which is what is stored, so a partial answer cannot set up a false "new owner" */
    static Count owners(Integer prev, int now) {
        if (prev == null) return new Count(false, now);
        return new Count(now > prev, Math.max(prev, now));
    }

    static final class Status {
        final boolean unknown, alert, store;
        Status(boolean unknown, boolean alert, boolean store) { this.unknown = unknown; this.alert = alert; this.store = store; }
    }

    /**
     * The car left the active register: only after the second empty answer in a row (repeated) and only when the register itself is not
     * empty (registerTotal: its row count, null when that request failed). An empty or unreachable register is unknown.
     */
    static Status status(boolean wasActive, boolean active, boolean repeated, Long registerTotal) {
        if (active || !wasActive) return new Status(false, false, active);
        if (!repeated) return new Status(true, false, wasActive);
        if (registerTotal == null || registerTotal <= 0) return new Status(true, false, wasActive);
        return new Status(false, true, false);
    }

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
