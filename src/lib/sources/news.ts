import { cachedSource, REVALIDATE, type Sourced } from "../cache";
import { fetchText } from "../http";
import { HRT_SPORT_CATEGORIES, isCroatianHeadline, type Sport } from "../sport-meta";
import type { Lang } from "../i18n";
import { parseRss } from "./rss";
import {
  screenHeadline,
  withoutAmbiguousNames,
  dedupeStories,
  diversifyStories,
  dropRehashes,
  looksEnglish,
  mentionsVienna,
  titleDateTooOld,
  type SportKind,
} from "../news-filter";
import { TV_GUIDE_SOURCE, LIVETICKER, TVGUIDE } from "../news-filter/page-type";
import { fold } from "../news-filter/text";

// Öffentliche Helfer (von Kultur-/Innovations-Quellen und Tests genutzt)
export { looksEnglish, mentionsVienna, titleDateTooOld, TV_GUIDE_SOURCE, LIVETICKER, TVGUIDE };
export { withoutAmbiguousNames as withoutNamesakes };

/**
 * Schlagzeilen (nur Titel + Quelle + Zeit + Link zum Original, Originalsprache).
 * Quellen: HRT-Sport-RSS (HR), Google-News-RSS-Suchen (DE + HR).
 * Nur Meldungen mit Bezug zu kroatischen Athleten/Teams.
 * Filter: src/lib/news-filter (allgemeine Methoden: Seitentyp, Namens-Mehrdeutigkeit, Sprache,
 * Spam-Score, Duplikate/Wiederholungen) – siehe dort und tests/news-filter.test.ts.
 * Ranking: "interessant" (Derby, Transfer, Vatreni-Drama, UFC/Boxen, klare
 * Ergebnisse) vor Routine (Vorschau, TV-Hinweise, Pressekonferenz) – rein
 * stichwortbasiert, es wird kein Text erfunden.
 */
export interface NewsItem {
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  lang: Lang;
  sport: Sport | "other";
  /** Interesse-Punkte aus Stichwörtern (ohne Aktualität) */
  interest: number;
  /** Kategorie-Etikett aus eindeutigem Stichwort, z. B. "derby" */
  tag?: NewsTag;
  /** Zeitpunkt der ersten Meldung derselben Geschichte (nur gesetzt, wenn mehrere Fassungen zusammengefasst wurden) */
  firstSeen?: string;
}

export type NewsTag = "derby" | "transfer" | "vatreni" | "ufc" | "boxing" | "injury" | "record";

export const HRT_FEED = "https://feed.hrt.hr/sport/page.xml";
const g = (q: string, lang: "de" | "hr") =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&${
    lang === "de" ? "hl=de&gl=AT&ceid=AT:de" : "hl=hr&gl=HR&ceid=HR:hr"
  }`;

export const GOOGLE_FEEDS: Array<{ url: string; lang: Lang; football: boolean }> = [
  { url: g("(Kroatien OR Vatreni OR Modrić OR Gvardiol OR Kovačić OR Kramarić OR Perišić OR Livaković OR Baturina) Fußball when:2d", "de"), lang: "de", football: true },
  { url: g("(\"Dinamo Zagreb\" OR \"Hajduk Split\" OR \"HNK Rijeka\" OR \"NK Osijek\" OR HNL) when:3d", "de"), lang: "de", football: true },
  { url: g("(Stanišić OR Sučić OR Gvardiol OR Budimir OR Pašalić OR Modrić OR Kovačić OR Baturina OR Dalić) when:2d", "de"), lang: "de", football: true },
  { url: g("(Zubac OR Hezonja OR Čilić OR Soldić OR Hrgović OR Plantić) when:4d", "de"), lang: "de", football: false },
  { url: g("(Soldić OR Hrgović OR Zubac OR Čilić OR Kroatien) (UFC OR Boxen OR NBA OR Tennis OR Handball) when:3d", "de"), lang: "de", football: false },
  { url: g("(HNL OR Vatreni OR Hajduk OR \"Dinamo Zagreb\" OR \"HNK Rijeka\" OR reprezentacija) nogomet when:2d", "hr"), lang: "hr", football: true },
  { url: g("(Soldić OR Hrgović OR Plantić OR Smakići OR UFC OR boks) when:3d", "hr"), lang: "hr", football: false },
];

const FOOTBALL =
  /nogomet|\bhnl\b|vatren|hajduk|dinamo|rijek|osijek|vara[zž]din|gorica|istra 1961|lokomotiv|slaven belupo|rude[sš]|vukovar|reprezentacij|modri[cć]|gvardiol|kova[cč]i[cć]|dali[cć]|bili[cć]|fu(ss|ß)ball|nations league|liga nacija|liga prvaka|konferencijsk|poljud|maksimir|livakovi[cć]|kramari[cć]|peri[sš]i[cć]|budimir|baturina|su[cč]i[cć]|stani[sš]i[cć]|derbi|derby/i;
const CROATIAN =
  /hrvat|kroat|croat|vatren|modri[cć]|gvardiol|kova[cč]i[cć]|dali[cć]|bili[cć]|\bhnl\b|hajduk|dinamo|rijek|osijek|livakovi[cć]|kramari[cć]|peri[sš]i[cć]|budimir|baturina|su[cč]i[cć]|stani[sš]i[cć]|pa[sš]ali[cć]|soldi[cć]|hrgovi[cć]|planti[cć]|smaki[cćq]i/i;


/**
 * Fußballbezug eines Titels. Mehrdeutige Namen (Budimir, Stanišić …) zählen nur mit Vornamen oder Sportkontext
 * (siehe news-filter/names.ts), z. B. Portal.hr "Budimir: Die Sanierung der Pfeiler der Pelješac-Brücke …" (28.11.2026).
 */
export function footballRelevant(title: string): boolean {
  return FOOTBALL.test(withoutAmbiguousNames(title, { sportHint: "football" satisfies SportKind }));
}

const SPORT_RX: Array<[Sport, RegExp]> = [
  ["mma", /\bufc\b|\bmma\b|soldi[cć]|oktagon|\bfnc\b/i],
  // Šimun Hrgović ist Fußballer (Vatreni-Kader), nur Filip Hrgović boxt
  ["boxing", /\bboks|\bbox(en|er|kampf)|(?<![sš]imun\s)hrgovi[cć]|planti[cć]|smaki[cćq]i|\bbkfc\b/i],
  ["tennis", /tenis|tennis|[cč]ili[cć]|mekti[cć]|pavi[cć]|veki[cć]|dodig|gojo|prizmi[cć]/i],
  ["basketball", /ko[sš]ark|basketball|\bnba\b|\baba\b|zubac|hezonja|matkovi[cć]|cibona|cedevita/i],
  ["handball", /rukomet|handball|\behf\b|nexe|kauboj/i],
];

/** Interesse-Stichwörter (ohne Diakritika, Kleinbuchstaben) */
const INTEREST: Array<{ rx: RegExp; pts: number; tag?: NewsTag }> = [
  // Hajduk/Dinamo nur als Paarung ("Hajduk – Dinamo", "Dinamo protiv Hajduka", "Hajduk gegen Dinamo 2:1"), nicht bei
  // bloßer Aufzählung: HRT "Određeni suci Dinamu i Hajduku u europskim izazovima" (24.11.2026) stand als "Derbi".
  { rx: /derbi|derby|vjecni|hajduk\p{L}*\s*(?:[-–—:]|\bvs\.?|\bprotiv\b|\bgegen\b)\s*(?:\d+\s*[:-]\s*\d+\s*)?dinam|dinam\p{L}*\s*(?:[-–—:]|\bvs\.?|\bprotiv\b|\bgegen\b)\s*(?:\d+\s*[:-]\s*\d+\s*)?hajduk/u, pts: 5, tag: "derby" },
  { rx: /transfer|prelaz|potpis|ugovor|wechsel|vertrag|produzi|odlazi u|stize u|zeli .{0,20}(napadac|igrac)/, pts: 3, tag: "transfer" },
  { rx: /\bufc\b|soldic/, pts: 3, tag: "ufc" },
  { rx: /(?<!simun )hrgovic|plantic|smakic|\bboks|\bboxen|\bbkfc\b/, pts: 3, tag: "boxing" },
  { rx: /vatren|reprezentacij|nationalteam|nationalmannschaft|dalic|bilic|\bnations league\b|liga nacija/, pts: 2, tag: "vatreni" },
  // Verletzung ohne Etikett: aus dem Titel ist oft nicht klar, wen es betrifft
  { rx: /ozljed|verletz|operacij|out za|pauzira/, pts: 1 },
  { rx: /rekord|povijes|histor|prvi put|erstmals|sensation|senzacij|\bsok\b|schock|spektak|preokret|nokaut|knockout|\bko\b|titul|prvak svijeta|weltmeister|\bfinale\b|\bfinalu\b/, pts: 2, tag: "record" },
  { rx: /pobjed|poraz|remi|sieg|niederlage|pleite|\d+\s*:\s*\d+|\d+-\d+/, pts: 1 },
  { rx: /modric|gvardiol|kovacic|zubac|cilic|soldic|(?<!simun )hrgovic|livakovic|kramaric|perisic|budimir|baturina/, pts: 1 },
];
/** Routine-Meldungen, die nach hinten rutschen */
const ROUTINE =
  /najav|uoci |uoči|konferencij|pressekonferenz|gdje gledati|u kojem programu|prijenos|tv-uebertragung|tv-übertragung|live-ticker|liveticker|im liveticker|im live|raspored|spielplan|aufstellung|kader -|- kader|sastav(i)? za|vremenska prognoza|ulaznic|tickets|kladionic/;

export function scoreHeadline(title: string): { interest: number; tag?: NewsTag } {
  const t = fold(title);
  let interest = 0;
  let tag: NewsTag | undefined;
  for (const r of INTEREST) {
    if (r.rx.test(t)) {
      interest += r.pts;
      if (!tag && r.tag) tag = r.tag;
    }
  }
  if (ROUTINE.test(t)) interest -= 3;
  return { interest, tag };
}

/** Funktion zum Nachvollziehen von Ablehnungen (Vergleich/Diagnose); wird im Livebetrieb nicht gesetzt */
export type RejectTrace = (info: { title: string; source: string; url: string; publishedAt: string; reason: string; detail?: string }) => void;

function sportOf(title: string, fallback: Sport | "other"): Sport | "other" {
  for (const [s, rx] of SPORT_RX) if (rx.test(title)) return s;
  return fallback;
}

function toIso(pub: string | null): string | null {
  if (!pub) return null;
  const t = Date.parse(pub);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function make(title: string, url: string, source: string, iso: string, lang: Lang, sport: Sport | "other"): NewsItem {
  const scored = scoreHeadline(title);
  // "Vatreni" = Fußball-Nationalteam. "reprezentacija" allein trifft auch andere Sportarten
  // (19.11.2026: HRT "Hrvatska reprezentacija otputovala u Kinu na SP" – Karate-Team-WM) → kein Vatreni-Etikett.
  if (scored.tag === "vatreni" && sport !== "football") scored.tag = undefined;
  // Frauen-Nationalteam ist nicht "Vatreni" (29.11.2026: sportschau "Nations League C Frauen: Kroatien gegen Gibraltar …")
  if (scored.tag === "vatreni" && /frauen|women|(?<!\p{L})(?:žen|zen(?:e|sk))|(?<!\p{L})kraljice(?!\p{L})/iu.test(title)) scored.tag = undefined;
  return { title, url, source, publishedAt: iso, lang, sport, ...scored };
}

export async function loadHrt(trace?: RejectTrace): Promise<NewsItem[]> {
  const items = parseRss(await fetchText(HRT_FEED));
  if (items.length === 0) throw new Error("HRT: empty feed");
  const out: NewsItem[] = [];
  for (const it of items) {
    let path = "";
    try {
      const u = new URL(it.link);
      if (u.hostname !== "sport.hrt.hr") continue; // keine Video-Dateien etc.
      path = u.pathname.split("/")[1] ?? "";
    } catch {
      continue;
    }
    const iso = toIso(it.pubDate);
    if (!iso) continue;
    const reject = (reason: string, detail?: string) => trace?.({ title: it.title, source: "HRT Sport", url: it.link, publishedAt: iso, reason, detail });
    const football = path === "hrvatski-nogomet" || path === "medunarodni-nogomet";
    const s = screenHeadline({ title: it.title, source: "HRT Sport", url: it.link, publishedAt: iso, feedLang: "hr", trusted: true, sportHint: football ? "football" : undefined });
    if (!s.ok) {
      reject(s.reason, s.detail);
      continue;
    }
    // Ein mehrdeutiger Name zählte nicht → die Meldung braucht auch ohne ihn einen kroatischen Bezug
    if (s.rel !== it.title && !CROATIAN.test(s.rel)) {
      reject("ambiguous-name");
      continue;
    }
    let sport: Sport | "other" | null = null;
    if (path === "hrvatski-nogomet") sport = "football";
    else if (path === "medunarodni-nogomet") sport = CROATIAN.test(it.title) ? "football" : null;
    else if (HRT_SPORT_CATEGORIES[path]) {
      // andere Sportarten: nur mit kroatischem Bezug (Stichwortliste)
      if (isCroatianHeadline(it.title)) sport = sportOf(it.title, HRT_SPORT_CATEGORIES[path]);
      else if (footballRelevant(it.title) && CROATIAN.test(it.title)) sport = "football";
    }
    if (!sport) {
      reject("not-croatian-sport");
      continue;
    }
    out.push(make(it.title, it.link, "HRT Sport", iso, "hr", sport));
  }
  return out;
}

export async function loadGoogle(feed: (typeof GOOGLE_FEEDS)[number], trace?: RejectTrace): Promise<NewsItem[]> {
  const items = parseRss(await fetchText(feed.url));
  const out: NewsItem[] = [];
  for (const it of items) {
    const iso = toIso(it.pubDate);
    if (!iso) continue;
    const source = it.source?.trim() || "Google News";
    // Google hängt " - Quelle" an den Titel an
    let title = it.title;
    if (it.source && title.endsWith(` - ${it.source}`)) title = title.slice(0, -(it.source.length + 3)).trim();
    const reject = (reason: string, detail?: string) => trace?.({ title, source, url: it.link, publishedAt: iso, reason, detail });
    const s = screenHeadline({ title, source, url: it.link, publishedAt: iso, feedLang: feed.lang });
    if (!s.ok) {
      reject(s.reason, s.detail);
      continue;
    }
    const rel = s.rel;
    if (!CROATIAN.test(rel) && !isCroatianHeadline(rel)) {
      reject(rel !== title ? "ambiguous-name" : "not-croatian");
      continue;
    }
    let sport: Sport | "other";
    if (feed.football) {
      if (!FOOTBALL.test(rel)) {
        reject(rel !== title ? "ambiguous-name" : "not-football");
        continue;
      }
      // Basketball-Ergebnis (z. B. "Zadar - Dinamo Zagreb 87:61") ist kein Fußball
      if (/\b\d{2,3}\s*:\s*\d{2,3}\b/.test(title)) {
        reject("basketball-score");
        continue;
      }
      sport = "football";
    } else {
      sport = sportOf(rel, "other");
      if (sport === "other") {
        reject("not-target-sport");
        continue;
      }
    }
    out.push(make(title, it.link, source, iso, s.lang, sport));
  }
  return out;
}

/** Duplikate entfernen (gleiche URL oder nahezu gleicher Titel in gleicher Sprache; beste Quelle bleibt). */
export function dedupeNews(all: NewsItem[]): NewsItem[] {
  return dedupeStories(all);
}

/** Gleiche Geschichte aus mehreren Medien zusammenfassen und Themen streuen (höchstens 2 Meldungen pro Spieler). */
export function diversifyNews(ranked: NewsItem[], perPlayer = 2): NewsItem[] {
  return diversifyStories(ranked, perPlayer);
}

const H = 3600_000;

/** Aktualitätsbonus: < 6 h +3, < 12 h +2, < 24 h +1 */
function recency(n: NewsItem, now: number): number {
  const age = now - Date.parse(n.publishedAt);
  return age < 6 * H ? 3 : age < 12 * H ? 2 : age < 24 * H ? 1 : 0;
}

/**
 * Auswahl für die Anzeige:
 *  - frisch = höchstens 36 h alt; reicht das nicht für `min` Einträge, werden die
 *    jüngsten älteren (bis 7 Tage) ergänzt.
 *  - Wiederholungen alter Geschichten (≥ 20 h nach der ersten Meldung, inhaltlich gleich) kommen nicht wieder
 *    und bekommen kein neues Datum.
 *  - Sprache: ausschließlich Meldungen in der Seitensprache (DE bzw. HR).
 *  - Reihenfolge: Interesse + Aktualität, bei Gleichstand neuere zuerst.
 */
export function pickNews(
  pool: NewsItem[],
  { lang, now = Date.now(), max = 8, min = 6, perSport }: { lang: Lang; now?: number; max?: number; min?: number; perSport?: number }
): NewsItem[] {
  const inWindow = pool.filter((n) => {
    const t = Date.parse(n.publishedAt);
    return t <= now + H && now - t <= 7 * 24 * H;
  });
  const valid = dropRehashes(inWindow);
  const fresh = valid.filter((n) => now - Date.parse(n.publishedAt) <= 36 * H);
  const rank = (a: NewsItem, b: NewsItem) =>
    b.interest + recency(b, now) - (a.interest + recency(a, now)) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
  // nur Meldungen in der Seitensprache – lieber weglassen als falsche Sprache zeigen
  const own = diversifyNews(fresh.filter((n) => n.lang === lang).sort(rank));
  const other: NewsItem[] = [];
  let chosen = [...own, ...other].slice(0, max);
  if (perSport) {
    // pro Sportart höchstens `perSport`, damit der Filter überall etwas findet
    const count = new Map<string, number>();
    chosen = [...own, ...other].filter((n) => {
      const c = count.get(n.sport) ?? 0;
      count.set(n.sport, c + 1);
      return c < perSport;
    });
  }
  if (chosen.length < min) {
    const older = valid
      .filter((n) => n.lang === lang && !chosen.includes(n))
      .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    // ältere nur ergänzen, wenn sie keine Wiederholung einer gewählten Geschichte sind
    const merged = diversifyNews([...chosen, ...older]);
    chosen = [...chosen, ...merged.filter((n) => !chosen.includes(n)).slice(0, min - chosen.length)];
  }
  return chosen.sort(rank);
}

export async function loadNews(trace?: RejectTrace): Promise<NewsItem[]> {
  const settled = await Promise.allSettled([loadHrt(trace), ...GOOGLE_FEEDS.map((f) => loadGoogle(f, trace))]);
  const ok = settled.filter((s): s is PromiseFulfilledResult<NewsItem[]> => s.status === "fulfilled");
  if (ok.length === 0) throw new Error("news: all feeds failed");
  const items = dedupeNews(ok.flatMap((s) => s.value));
  if (items.length === 0) throw new Error("news: no relevant items");
  return items;
}

/** Gesamter Pool (alle Sportarten, beide Sprachen), 5 min gecacht. */
export function getNews(): Promise<Sourced<NewsItem[]> | null> {
  return cachedSource(["news-v27"], REVALIDATE.news, () => loadNews());
}
