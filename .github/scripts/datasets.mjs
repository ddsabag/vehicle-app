// The ministry datasets the app depends on: shared by the daily health check and the schema guard.
// The cars the bots look up are read from the register at run time and never printed: until 24.12.2026 one real car's plate stood here (constitution
// rule 10). Private cars made in 2018: the test and the ownership registers hold their like (98 of 100), and five are asked for at once, so that a
// car they do not hold (a former taxi, a personal import) is no false alarm. [] when the active register does not answer
export async function anyCars(n = 5, get = fetch, limitMs = 20000) {
  const q = new URLSearchParams({ resource_id: SETS[0].id, limit: String(n), offset: "500", fields: "mispar_rechev", filters: JSON.stringify({ shnat_yitzur: 2018, sug_degem: "P" }) });
  try {
    const r = await get(`https://data.gov.il/api/3/action/datastore_search?${q}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(limitMs) });
    return r.ok ? ((await r.json())?.result?.records || []).map(x => String(x.mispar_rechev || "")).filter(p => /^\d{7,8}$/.test(p)) : [];
  } catch { return []; }
}
export const carFilter = (s, cars) => !s.car ? s.filters : cars && cars.length ? { mispar_rechev: cars } : null;
// The plates a probe on GitHub may be given (inspect.yml PLATES): the rule's example plate, nothing else; with none the scripts take anyCars(1).
// The run's inputs, its log (the step env is printed at the top, PLATES included) and its output are public, and base64 or a hash of a plate is the
// plate itself, so a reported car is reproduced with made-up register rows, never looked up by its plate here.
// 1234567 was dropped on 12.11.2026 (CEO full review): it is not a made-up plate
export const EXAMPLE_PLATES = ["7654321"];
export function probePlates(raw, fallback = "") {
  const text = String(raw || fallback), plates = text.split(",").map(s => s.replace(/\D/g, "")).filter(Boolean);
  // only digits, dashes, commas and spaces: anything else (base64 or a hash with no digits at all, deep audit 21.11) is refused unread
  if (/[^\d\s,-]/.test(text) || (text.trim() && !plates.length) || plates.some(p => !EXAMPLE_PLATES.includes(p)))
    throw new Error(`PLATES takes the example plates only (${EXAMPLE_PLATES.join(", ")}): this run's inputs, log and output are public, and base64 or a hash of a plate is the plate itself`);
  return plates;
}

// What Ministry watch published this morning (status.json on the data-status branch, the file the app reads): the keys and titles of the
// datasets it found down, when it checked in the last 12 hours. [] = every dataset answered; null = no fresh reading (unread, stale, broken).
// Data truth and Site smoke ask it before ringing about a failure that a ministry outage explains: Ministry watch already rang for it.
export const STATUS_URL = "https://raw.githubusercontent.com/ddsabag/vehicle-app/data-status/status.json";
export async function ministryDown(now = Date.now(), get = u => fetch(u, { signal: AbortSignal.timeout(10000) })) {
  try {
    const r = await get(STATUS_URL);
    if (!r.ok) return null;
    const j = await r.json(), age = now - Date.parse(j?.checked);
    if (!(age >= 0 && age < 12 * 36e5) || !j.sets) return null;
    return SETS.filter(s => j.sets[s.key]?.ok === false).map(s => ({ key: s.key, title: s.title }));
  } catch { return null; }
}
// A history a bot published on its data branch, read so that today can be added to it. null = nothing published yet (404); undefined = three reads
// failed, and then the bot leaves the file as it is: written from nothing, a history of months would start again from one day.
export async function readHistory(url, get = u => fetch(u, { signal: AbortSignal.timeout(20000) }), wait = 5000) {
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise(r => setTimeout(r, wait));
    try { const h = await get(url); if (h.ok) return await h.json(); if (h.status === 404) return null; } catch {}
  }
}
// maxAge = days since last_modified before we call the data stale (per-car sets update daily-ish, per-model sets rarely)
// car = looked up by plate, for cars of the register (anyCars; also proves the filter column still works); expectEmpty = known ministry outage, reported as a note, not an alert
// (none today: owners carried it until it answered again, with 5.5 million rows and the sample plate found, in October 2026)
export const SETS = [
  { key: "active", impact: "בדיקת רכב לפי מספר רישוי תציג ״הרכב לא נמצא״ או תיכשל", title: "רכב פרטי ומסחרי (vehicle_info)", id: "053cea08-09bc-40ec-8f7a-156f0677aff3", maxAge: 7,
    filters: null, car: true, fields: ["mispar_rechev", "tozeret_nm", "shnat_yitzur", "kinuy_mishari", "sug_delek_nm", "tokef_dt"] },
  { key: "tech", impact: "היסטוריית הטסטים והק״מ של הרכב לא תוצג", title: "היסטוריית מפרט ורישוי", id: "56063a99-8a3e-4ff4-912e-5966c0279bad", maxAge: 7,
    filters: null, car: true, fields: ["mispar_rechev"] },
  { key: "recalls", impact: "ריקולים פתוחים לא יוצגו לרכב", title: "ריקולים לפי רכב", id: "36bf1404-0be4-49d2-82dc-2f1ead4a8b93", maxAge: 7,
    filters: null, fields: ["MISPAR_RECHEV"] },
  { key: "modelRecalls", impact: "פרטי תיקון הריקול (לפי דגם) לא יוצגו", title: "ריקולים לפי דגם", id: "2c33523f-87aa-44ec-a736-edbb0a82975e", maxAge: 45,
    filters: null, fields: ["TOZAR_TEUR", "RECALL_ID"] },
  { key: "wltp", impact: "מפרט טכני, צריכת דלק ויכולת גרירה לא יוצגו", title: "מפרט טכני (WLTP)", id: "142afde2-6228-49f9-8a29-9b6c3a0cbe40", maxAge: 45,
    filters: null, fields: ["tozeret_cd", "degem_cd", "shnat_yitzur", "kosher_grira_im_blamim"] },
  { key: "owners", impact: "היסטוריית הבעלויות לא תוצג", title: "היסטוריית בעלויות", id: "bb2355dc-9ec7-4f06-9c3f-3344672171da", maxAge: 7,
    filters: null, car: true, fields: ["mispar_rechev", "baalut_dt", "baalut"] },
];
