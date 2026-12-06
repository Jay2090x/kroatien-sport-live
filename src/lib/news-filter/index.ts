/**
 * News-Filter: allgemeine Methoden statt einer wachsenden Liste von Einzelfall-Sperren.
 *
 *   screenHeadline      → ein Titel/eine Quelle durchläuft: Themen-Ausschluss, unzuverlässige Quellen, Spam-/Clickbait-Score,
 *                         Re-Uploads, Seitentyp (Liveticker, Ticker-Ereignis, TV-Programm, Spielplan/Ergebnis/Tabelle/Tickets/
 *                         Kader, Vergleich, Podcast, Stub), Wien/Vienna, Datum im Titel, Namens-Mehrdeutigkeit, Sprache.
 *   dedupeStories / diversifyStories / dropRehashes (story.ts) → doppelte Meldungen, dieselbe Partie, Wiederholungen.
 *
 * Jede Ablehnung nennt einen `reason`; tests/news-filter.test.ts hält jeden früheren Live-Fehler als Regressionstest fest.
 */
import { classifyPage } from "./page-type";
import { spamScore, SPAM_THRESHOLD } from "./spam";
import { checkLanguage, looksEnglish } from "./language";
import { withoutAmbiguousNames, type SportKind } from "./names";
import { stripSourceSuffix } from "./text";

export { classifyPage, type PageType } from "./page-type";
export { spamScore, isSpam, SPAM_THRESHOLD } from "./spam";
export { checkLanguage, looksEnglish, foreignScore } from "./language";
export { withoutAmbiguousNames, type SportKind } from "./names";
export * from "./story";
export { normalizeTitle, titleSig, nearDuplicate, scoreOf } from "./text";

/** Themen, die in einer Sport-Schlagzeilenliste nichts zu suchen haben (Daten, Wetten, Jugend, Kultur) */
export const EXCLUDE =
  /live-updates|kader (&|und) aufstellung|weitere spiele|\btipp\b|prognose|futsal|\bu-?1[5-9]\b|\bu-?2[01]\b|junior|kadet|transfermarkt|fussballdaten|saison-stats|ligavergleich|spielerprofil|ora[sš]je|negotin|formula|horoskop|kladionic|quote[n]? |\bwett(?:en|e|quoten?|tipps?|anbieter|bonus)\b|\bfilm\b|kino\b|schauspiel|oscar|netflix|dokumentar/i;

/**
 * Maschinell übersetzte Aggregatoren, Podcast-Verzeichnisse, Amateurportale (FuPa): Meldungen lassen sich
 * nicht prüfen bzw. betreffen Namensvettern (Vietnam.vn 03.11., L'Unione Sarda 17.11., SuaraGarut 27.11., FuPa 29.11.).
 */
export const UNRELIABLE_SOURCE =
  /suara[a-z]*\.id|\bsuara\b|vietnam\.vn|baomoi|vietnamplus|vtc\.vn|znews|24h\.com\.vn|unione ?sarda|howl\.link|podtail|podbean|podcasts\.apple|spreaker|\bfupa\b/i;

/**
 * Video-Reuploads fremder Kanäle ("A - B | Highlights 3. Liga | MAGENTA SPORT Kovacic (9nvLDcUBHQ)"):
 * zwei oder mehr " | "-Trenner oder eine angehängte YouTube-ID in Klammern.
 */
export const REUPLOAD = /\s\|\s[^|]*\s\|\s|\((?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{9,12}\)\s*$/;

/**
 * Wien/Vienna darf nirgends auf der Seite stehen (Wunsch der Betreiberin). Erkennt Wien/Wiener/Vienna und
 * kroatisch Beč/Beča/Beču/bečki ….
 */
const VIENNA_RX = /(?<![\p{L}\d])(?:wien(?:er|erin|erinnen|s)?|vienna|viennese|beč(?:a|u|om|k[aeiou]\p{L}*)?)(?![\p{L}\d])/iu;
export function mentionsVienna(text: string): boolean {
  return VIENNA_RX.test(text);
}

const MONTHS: Record<string, number> = {
  januar: 1, jänner: 1, februar: 2, märz: 3, maerz: 3, april: 4, mai: 5, juni: 6, juli: 7, august: 8, september: 9, oktober: 10, november: 11, dezember: 12,
  siječnja: 1, veljače: 2, ožujka: 3, travnja: 4, svibnja: 5, lipnja: 6, srpnja: 7, kolovoza: 8, rujna: 9, listopada: 10, studenoga: 11, prosinca: 12,
};

/**
 * Datum im Titel deutlich vor dem Veröffentlichungstag → alte Meldung mit neuem Datum.
 *  - "29.09.2026" ab > maxDays + 1 Tage Abstand (wie bisher),
 *  - "27.04." bzw. "27. April" (ohne Jahr, nur Vergangenheit im selben Jahr) ab > 4 Tage Abstand.
 */
export function titleDateTooOld(title: string, publishedIso: string, maxDays = 2): boolean {
  const pub = Date.parse(publishedIso);
  const full = title.match(/\b(\d{1,2})\.(\d{1,2})\.(20\d{2})\b/);
  if (full) {
    const d = Date.UTC(Number(full[3]), Number(full[2]) - 1, Number(full[1]));
    return pub - d > (maxDays + 1) * 86400000;
  }
  const year = new Date(pub).getUTCFullYear();
  const cand: number[] = [];
  const dm = title.match(/(?<![\d.])(\d{1,2})\.(\d{1,2})\.(?!\d)/);
  if (dm && Number(dm[2]) <= 12 && Number(dm[1]) <= 31) cand.push(Date.UTC(year, Number(dm[2]) - 1, Number(dm[1])));
  const nm = title.match(/(?<![\d.])(\d{1,2})\.\s*(januar|jänner|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember|siječnja|veljače|ožujka|travnja|svibnja|lipnja|srpnja|kolovoza|rujna|listopada|studenoga|prosinca)\b/i);
  if (nm) cand.push(Date.UTC(year, MONTHS[nm[2].toLowerCase()] - 1, Number(nm[1])));
  return cand.some((d) => d <= pub && pub - d > 4 * 86400000);
}

export interface ScreenInput {
  title: string;
  source?: string | null;
  url?: string | null;
  publishedAt: string;
  /** Sprache des Feeds (Google hl=de/hl=hr bzw. HRT = hr) */
  feedLang: "de" | "hr";
  /** Redaktionell vertraute Quelle (HRT): keine Sprach-/Quellenprüfung, kein Stub-Muster */
  trusted?: boolean;
  /** Quelle ist sicher eine Sportrubrik (z. B. HRT "hrvatski-nogomet") */
  sportHint?: SportKind;
}

export type ScreenResult =
  | { ok: true; rel: string; lang: "de" | "hr" }
  | { ok: false; reason: string; detail?: string };

const no = (reason: string, detail?: string): ScreenResult => ({ ok: false, reason, detail });

export function screenHeadline(inp: ScreenInput): ScreenResult {
  const source = inp.source ?? "";
  const title = stripSourceSuffix(inp.title, source);
  if (EXCLUDE.test(title) || (!inp.trusted && EXCLUDE.test(source))) return no("excluded-topic");
  if (!inp.trusted) {
    if (UNRELIABLE_SOURCE.test(source)) return no("unreliable-source", source);
    if (looksEnglish(title)) return no("english");
    if (REUPLOAD.test(title)) return no("video-reupload");
  }
  const spam = spamScore(title, inp.trusted ? "" : source);
  if (spam.score >= SPAM_THRESHOLD) return no("spam", `${spam.score}: ${spam.signals.join(", ")}`);
  const page = classifyPage({ title, source: inp.trusted ? null : source, url: inp.url });
  if (page && !(inp.trusted && page === "stub")) return no(`page:${page}`);
  if (mentionsVienna(title)) return no("vienna");
  if (titleDateTooOld(title, inp.publishedAt)) return no("title-date-old");
  const rel = withoutAmbiguousNames(title, { sportHint: inp.sportHint });
  if (inp.trusted) return { ok: true, rel, lang: inp.feedLang };
  const lang = checkLanguage(title, inp.feedLang);
  if (!lang.ok) return no(`language:${lang.reason}`);
  return { ok: true, rel, lang: lang.lang };
}
