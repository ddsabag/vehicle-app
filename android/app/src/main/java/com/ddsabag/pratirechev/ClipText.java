package com.ddsabag.pratirechev;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What leaves the phone's clipboard for the page when the paste button is pressed: numbers, and the few words by which the page tells a
 * plate from a phone, a price, a mileage or a one-time code (plateInText in index.html, which does the choosing). Every other word goes as
 * one letter, so a copied password or message never reaches the page. Up to 1.41.0 the first run of digits was taken here, and
 * "208 2020, מספר 76-543-21" gave the model and the year. Kept apart from Android so CI runs it with the page's own function
 * (clip-text-test.mjs).
 */
final class ClipText {
    private ClipText() {}

    private static final int MAX = 4000;   // a plate stands in a message or an ad, not in a book
    private static final Pattern MARKS = Pattern.compile("[\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2069\\ufeff]");
    private static final Pattern HYPHENS = Pattern.compile("[\\u2010-\\u2015\\u2212\\u05be]");
    private static final Pattern SPACES = Pattern.compile("[\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000]");   // a space that does not break the line (copied from a page, a sheet or a document): the page's \\s holds these, Java's does not
    private static final Pattern LINK = Pattern.compile("(?:https?://|www\\.)\\S+", Pattern.CASE_INSENSITIVE);
    private static final Pattern PLATE = Pattern.compile("(?:[?&]plate=|//(?:www\\.)?luchit\\.app/[^#]*#)([0-9]{5,8})(?![0-9])", Pattern.CASE_INSENSITIVE);
    private static final Pattern WORD = Pattern.compile("[^0-9\\s.,:/\\u20aa-]+");
    private static final Pattern KEEP = Pattern.compile("רכב|רישוי|לוחית|מספר|טל|נייד|פלאפון|קוד|מחיר|שקל|ש.?ח|ק.?מ|phone|tel|code", Pattern.CASE_INSENSITIVE);
    private static final Pattern LATIN = Pattern.compile("[A-Za-z_]");

    static String mask(CharSequence text) {
        if (text == null || text.length() == 0) return "";
        String t = text.subSequence(0, Math.min(text.length(), MAX)).toString();
        t = SPACES.matcher(HYPHENS.matcher(MARKS.matcher(t).replaceAll("")).replaceAll("-")).replaceAll(" ");
        StringBuilder out = new StringBuilder();
        Matcher link = LINK.matcher(t);
        int at = 0;
        while (link.find()) {
            words(out, t.substring(at, link.start()));
            Matcher p = PLATE.matcher(link.group());
            out.append(' ').append(p.find() ? p.group(1) : "א").append(' ');   // of a link only our own number (plate=, luchit.app/#number), as in the page
            at = link.end();
        }
        words(out, t.substring(at));
        return out.toString().trim();
    }

    private static void words(StringBuilder out, String s) {
        Matcher m = WORD.matcher(s);
        int at = 0;
        while (m.find()) {
            String w = m.group();
            out.append(s, at, m.start());
            if (KEEP.matcher(w).find()) out.append(w);
            else out.append(LATIN.matcher(w).find() ? 'x' : 'א');   // a digit that touches a Latin letter is no plate (a chassis number), so the letter's kind stays
            at = m.end();
        }
        out.append(s, at, s.length());
    }
}
