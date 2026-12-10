// Parser für die sichtbaren Texte der Seite (DE und HR). Arbeiten auf Token-Listen aus core.tokens().
import { monthIdx, nearestYear, zoned } from "./core.mjs";

const ABBR = /^[A-ZŠĐČĆŽ]{2,4}$/u;
const INT = /^\d+$/;
export const L10N = {
  de: {
    next: "Nächstes Länderspiel", lastRes: "Letzte Ergebnisse", upcoming: "Demnächst", results: "Ergebnisse",
    recent: "Zuletzt", vatScheduled: "Angesetzt", hnlHead: "Verein", stand: "Stand", postponed: "verschoben",
  },
  hr: {
    next: "Sljedeća utakmica reprezentacije", lastRes: "Posljednji rezultati", upcoming: "Uskoro", results: "Rezultati",
    recent: "Nedavno", vatScheduled: "Zakazano", hnlHead: "Klub", stand: "Stanje", postponed: "odgođeno",
  },
};

/** "Sa., 27. März, 20:45" / "sub, 27. ožu 20:45" → {day, month, hh, mm, date}; mit Jahr
 *  ("Sa., 12. Juni 2027, 20:45" / "sub, 12. lip 2027. 20:45") wird das angegebene Jahr genommen.
 *  Ohne Jahr: nächstliegendes Jahr zum Prüfzeitpunkt – das lag bei Terminen ~6 Monate voraus falsch
 *  (live 10.12.2026: Kalender „Sa., 12. Juni, 20:45“ = 2027 als 12.06.2026 gewertet → FAIL). */
export function parseKickoffText(txt, lang, ref = new Date()) {
  const m = txt.match(/(\d{1,2})\.\s?(\p{L}+)\.?(?:\s+(20\d{2})\.?)?,?\s+(\d{2}):(\d{2})/u);
  if (!m) return null;
  const month = monthIdx(m[2], lang);
  if (!month) return null;
  const date = m[3] ? zoned(+m[3], month, +m[1], +m[4], +m[5]) : nearestYear(+m[1], month, ref, +m[4], +m[5]);
  return { day: +m[1], month, year: m[3] ? +m[3] : null, hh: +m[4], mm: +m[5], date };
}

export function parseNextMatch(t, lang, ref) {
  const i = t.indexOf(L10N[lang].next);
  if (i < 0) return null;
  const w = t.slice(i, i + 24);
  const k = w.indexOf("–");
  if (k < 3) return null;
  const when = w.map((x) => parseKickoffText(x, lang, ref)).find(Boolean);
  return { homeAbbr: w[k - 2], home: w[k - 1], awayAbbr: w[k + 1], away: w[k + 2], when };
}

/** Startseite "Letzte Ergebnisse": Datum, Kürzel, Name, h, ":", a, Kürzel, Name */
export function parseHomeResults(t, lang) {
  const i = t.indexOf(L10N[lang].lastRes);
  if (i < 0) return null;
  const out = [];
  for (let k = i + 1; k < t.length && t[k] !== L10N[lang].stand; k++) {
    if (!/^\d\d\.\s?\d\d\.\s?\d\d\.?$/.test(t[k])) continue;
    if (ABBR.test(t[k + 1]) && INT.test(t[k + 3]) && t[k + 4] === ":" && INT.test(t[k + 5]) && ABBR.test(t[k + 6])) {
      out.push({ date: t[k].replace(/\s/g, "").replace(/\.$/, ""), homeAbbr: t[k + 1], home: t[k + 2], hs: +t[k + 3], as: +t[k + 5], awayAbbr: t[k + 6], away: t[k + 7] });
    }
  }
  return out;
}

/** /vatreni: "Angesetzt" und "Ergebnisse" */
export function parseVatreniPage(t, lang) {
  const L = L10N[lang];
  const iS = t.indexOf(L.vatScheduled);
  const iR = t.lastIndexOf(L.results);
  if (iR < 0) return null;
  const rowAt = (k) => {
    if (!/^\d\d\.\s?\d\d\.\s?\d\d\.?$/.test(t[k]) || !ABBR.test(t[k + 1])) return null;
    const date = t[k].replace(/\s/g, "").replace(/\.$/, "");
    const sc = t[k + 3].match(/^(\d+)\s*:\s*(\d+)$/);
    if (sc && ABBR.test(t[k + 4])) return { date, homeAbbr: t[k + 1], home: t[k + 2], hs: +sc[1], as: +sc[2], awayAbbr: t[k + 4], away: t[k + 5], comp: t[k + 6] };
    if (t[k + 3] === "–" && ABBR.test(t[k + 4])) return { date, homeAbbr: t[k + 1], home: t[k + 2], hs: null, as: null, awayAbbr: t[k + 4], away: t[k + 5], comp: t[k + 6], when: t[k + 7] };
    return null;
  };
  const scheduled = [];
  if (iS >= 0) for (let k = iS + 1; k < iR; k++) { const r = rowAt(k); if (r) scheduled.push(r); }
  const results = [];
  for (let k = iR + 1; k < t.length && t[k] !== L.stand; k++) { const r = rowAt(k); if (r) results.push(r); }
  return { scheduled, results };
}

/** Tabellen auf der Startseite: erstes "#" = Nations League, zweites "#" = HNL */
function tableAfter(t, startIdx, cols) {
  const rows = [];
  let k = startIdx + 1;
  while (k < t.length && t[k] !== "#") k++;
  if (k >= t.length) return { rows, end: startIdx };
  // Kopfzeile überspringen bis zur ersten Rangnummer 1
  while (k < t.length && t[k] !== "1") k++;
  for (let rank = 1; k < t.length && t[k] === String(rank); rank++) {
    const r = cols(t, k);
    if (!r) break;
    rows.push({ rank, ...r.row });
    k = r.next;
  }
  return { rows, end: k };
}
export function parseTables(t) {
  const hashes = t.map((x, i) => (x === "#" ? i : -1)).filter((i) => i >= 0);
  const nl = (() => {
    if (hashes.length < 2) return null;
    const res = tableAfter(t, hashes[0] - 1, (a, k) => {
      if (!(ABBR.test(a[k + 1]) && INT.test(a[k + 3]) && INT.test(a[k + 4]) && a[k + 5] === ":" && INT.test(a[k + 6]) && INT.test(a[k + 7]))) return null;
      return { row: { abbr: a[k + 1], team: a[k + 2], p: +a[k + 3], gf: +a[k + 4], ga: +a[k + 6], pts: +a[k + 7] }, next: k + 8 };
    });
    return { title: t[hashes[0] - 1], rows: res.rows };
  })();
  const hnl = (() => {
    const idx = hashes.length >= 2 ? hashes[1] : -1;
    if (idx < 0) return null;
    const res = tableAfter(t, idx - 1, (a, k) => {
      if (!(ABBR.test(a[k + 1]) && [3, 4, 5, 6, 7].every((o) => INT.test(a[k + o])) && a[k + 8] === ":" && INT.test(a[k + 9]))) return null;
      const diff = Number(String(a[k + 10]).replace("−", "-"));
      if (!Number.isFinite(diff) || !INT.test(a[k + 11])) return null;
      return {
        row: { abbr: a[k + 1], team: a[k + 2], p: +a[k + 3], w: +a[k + 4], d: +a[k + 5], l: +a[k + 6], gf: +a[k + 7], ga: +a[k + 9], diff, pts: +a[k + 11] },
        next: k + 12,
      };
    });
    return { rows: res.rows, end: res.end };
  })();
  return { nl, hnl };
}

/** HNL-Spielplan unter der Tabelle: Tag, Uhrzeit, Heim, Kürzel, Ergebnis|–:–, Kürzel, Gast */
export function parseHnlGames(t, lang, from) {
  const L = L10N[lang];
  const out = [];
  let round = null;
  for (let k = from; k < t.length; k++) {
    if (t[k] === L.stand) break;
    const rm = t[k].match(/^(\d+)\.\s?(?:Runde|kolo)/);
    if (rm) round = +rm[1];
    const day = t[k].match(/^\p{L}{2,3}\.?,\s?(\d{1,2})\.\s?(\p{L}+)\.?$/u);
    if (day && /^\d\d:\d\d$/.test(t[k + 1]) && ABBR.test(t[k + 3]) && /^(\d+:\d+|–:–)$/.test(t[k + 4]) && ABBR.test(t[k + 5])) {
      const month = monthIdx(day[2], lang);
      const [hh, mm] = t[k + 1].split(":").map(Number);
      const sc = t[k + 4].match(/^(\d+):(\d+)$/);
      out.push({ round, date: month ? nearestYear(+day[1], month, new Date(), hh, mm) : null, home: t[k + 2], homeAbbr: t[k + 3], away: t[k + 6], awayAbbr: t[k + 5], hs: sc ? +sc[1] : null, as: sc ? +sc[2] : null });
    }
  }
  return out;
}

/** Aktuelle HNL-Runde laut Seite ("Vorschau 16. Runde" / "Najava 16. kola") */
export function parseHnlRound(t) {
  for (const x of t) {
    const m = x.match(/^(?:Vorschau|Najava)\s+(\d+)\.\s?(?:Runde|kola)/);
    if (m) return +m[1];
  }
  for (const x of t) {
    const m = x.match(/^(\d+)\.\s?(?:Runde|kolo)$/);
    if (m) return +m[1];
  }
  return null;
}

/** "Stand: 06.12., 21:43" / "Stanje: 06. 12. 11:28" → älteste und neueste Zeit */
export function parseStand(t, lang, ref = new Date()) {
  const out = [];
  const L = L10N[lang];
  for (let k = 0; k < t.length - 1; k++) {
    if (t[k] !== L.stand) continue;
    const m = (t[k + 1] === ":" ? t[k + 2] : t[k + 1]).match(/(\d\d)\.\s?(\d\d)\.,?\s+(\d\d):(\d\d)/);
    if (!m) continue;
    out.push(nearestYear(+m[1], +m[2], ref, +m[3], +m[4]));
  }
  return out;
}

/** Abschnitt "Demnächst"/"Uskoro": Tagesüberschriften mit Uhrzeiten und Beschreibung.
 *  Endet bei "Zuletzt"/"Nedavno", "Ergebnisse"/"Rezultati", Schlagzeilen oder "Stand".
 *  Einträge mit Ausgang (S/N/U bzw. P/N/I) sind Ergebnisse. Endstände wie 18:26 nach einem
 *  solchen Ausgang sind keine Uhrzeiten (live 06.12.2026: Handball Tschechien – Kroatien 18:26
 *  unter „Zuletzt“ wurde sonst als Termin 18:26 Uhr unter Demnächst gewertet). */
export function parseUpcoming(t, lang, ref = new Date()) {
  const L = L10N[lang];
  const i = t.indexOf(L.upcoming);
  if (i < 0) return null;
  const endHead = new Set([L.results, L.recent, "Schlagzeilen", "Naslovi", L.stand].filter(Boolean));
  let j = t.findIndex((x, k) => k > i && endHead.has(x));
  if (j < 0) j = Math.min(t.length, i + 400);
  const items = [];
  let day = null, cur = null;
  const heading = /(?:^|·\s*)\p{L}+,\s*(\d{1,2})\.\s*(\p{L}+)$/u;
  const isClock = (tok, prev) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(tok) && !/^[SNUPI]$/.test(prev ?? "");
  const flush = () => {
    if (cur && !cur.raw.some((x) => /^[SNUPI]$/.test(x))) items.push({ day: cur.day, time: cur.time, start: cur.start, desc: cur.raw.filter((x) => x !== "·").slice(0, 6).join(" ") });
    cur = null;
  };
  for (let k = i + 1; k < j; k++) {
    const h = t[k].match(heading);
    if (h && monthIdx(h[2], lang)) { flush(); day = { d: +h[1], m: monthIdx(h[2], lang), label: t[k] }; continue; }
    if (!day) continue;
    const tm = isClock(t[k], t[k - 1]) ? t[k].match(/^([01]\d|2[0-3]):([0-5]\d)$/) : null;
    const open = /^(Uhrzeit offen|vrijeme nije poznato)$/.test(t[k]);
    if (tm || open) {
      flush();
      cur = { day: day.label, time: tm ? t[k] : null, start: nearestYear(day.d, day.m, ref, tm ? +tm[1] : 12, tm ? +tm[2] : 0), raw: [] };
    } else if (cur) cur.raw.push(t[k]);
  }
  flush();
  return items;
}

/** Spielseite: Heim/Gast, Stand, LIVE-Marke mit Minute/Halbzeit */
export function parseGamePage(t) {
  const i = t.findIndex((x, k) => /^\d+$/.test(x) && t[k + 1] === ":" && /^\d+$/.test(t[k + 2]) && ABBR.test(t[k + 3]) && ABBR.test(t[k - 2] ?? ""));
  if (i < 2) return null;
  const live = t.slice(i, i + 14).findIndex((x) => /^(?:LIVE|UŽIVO)\b/u.test(x));
  let minute = null, halftime = false;
  if (live >= 0) {
    for (const x of t.slice(i + live, i + live + 4)) {
      const m = x.match(/(\d+)(?:\s*\+\s*(\d+))?\s*['′’]/);
      if (m) { minute = m[2] ? `${m[1]}+${m[2]}'` : `${m[1]}'`; break; }
      if (/halbzeit|poluvrijeme|pauza|pause/i.test(x)) { halftime = true; break; }
    }
  }
  return { homeAbbr: t[i - 2], home: t[i - 1], hs: +t[i], as: +t[i + 2], awayAbbr: t[i + 3], away: t[i + 4], isLive: live >= 0, minute, halftime, liveTokens: live >= 0 ? t.slice(i + live, i + live + 4).join(" | ") : "" };
}

/** Schlagzeilen (Google-News-/Quellen-Links): Titel, Quelle, Zeit, Sprache, Sportart-Tag */
export function parseNews(html) {
  const items = [];
  const re = /<li\b([^>]*)>\s*<a\b([^>]*?)href="([^"]+)"([^>]*)>((?:(?!<\/a>)[\s\S])*?)<\/a><span class="news-meta">([\s\S]*?)<\/span><\/li>/g;
  for (const m of html.matchAll(re)) {
    const attrs = m[1] ?? "";
    const inner = m[5];
    const langAttr = `${m[2]} ${m[4]}`.match(/\blang="(\w+)"/)?.[1];
    const emoji = inner.match(/<span aria-hidden="true">([^<]*)</)?.[1]?.trim() ?? null;
    const title = inner.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    const meta = m[6];
    const time = meta.match(/dateTime="([^"]+)"/)?.[1] ?? null;
    const lang = (langAttr ?? meta.match(/class="nlang">(\w+)/)?.[1] ?? "").toLowerCase();
    const tag = meta.match(/class="ntag">([^<]+)/)?.[1] ?? null;
    const source = meta
      .replace(/<span class="(?:ntag|nlang)">[^<]*<\/span>/g, "")
      .replace(/<time[\s\S]*?<\/time>/g, "")
      .replace(/<[^>]+>/g, "")
      .replace(/[·\s]+$/g, "")
      .replace(/^[\s·]+/g, "")
      .trim();
    items.push({ title: decodeEntities(title), url: decodeEntities(m[3]), source: decodeEntities(source), time, lang, tag, sport: attrs.match(/data-sport="([^"]+)"/)?.[1] ?? null, emoji });
  }
  return items;
}
function decodeEntities(s) {
  return s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}
