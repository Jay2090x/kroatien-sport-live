/**
 * Seitentyp-Erkennung aus Quelle, URL und Titelmuster.
 *
 * Google News und andere Aggregatoren liefern auch Seiten, die keine Meldung sind: Liveticker, Ticker-Ereignisse,
 * Spielpläne/Ergebnis-/Tabellen-/Ticket-/Kaderseiten, TV-Programm, Vergleichsseiten, Podcast-Folgen. Sie werden
 * oft Tage nach dem Spiel mit frischem Datum neu indexiert. Statt jeden Einzelfall zu sperren, ordnet
 * `classifyPage` jede Seite einem Typ zu; jeder Typ hat allgemeine Muster (die bisherigen Einzelfälle aus der
 * Git-Historie sind Testfälle in tests/news-filter.test.ts).
 */

export type PageType =
  | "liveticker"
  | "ticker_event"
  | "tv_listing"
  | "broadcast_page"
  | "service_howto_watch"
  | "fixture_page"
  | "result_page"
  | "table_page"
  | "ticket_page"
  | "squad_page"
  | "comparison"
  | "stats_page"
  | "data_site"
  | "podcast"
  | "stub";

export interface PageInput {
  title: string;
  source?: string | null;
  url?: string | null;
}

/** Datenportale: liefern Spielseiten statt Meldungen */
const DATA_SITE_SOURCE =
  /flashscore|sofascore|livescore|besoccer|soccerway|fotmob|365scores|fussballdaten|transfermarkt|weltfussball|worldfootball|footystats|forebet|oddsportal|betexplorer|forza football|\bscore ?bat\b/i;

/** Podcast-Verzeichnisse liefern Episodentitel statt Meldungen (Howl.Link, 20.11.2026) */
const PODCAST_SOURCE = /howl\.link|podtail|podbean|podcasts\.apple|spreaker|podimo|podcast\.de|audible|\bpodcast\b/i;
const PODCAST_TITLE = /\bfolge\s*#?\d+\b|\bepisode\s*#?\d+\b|\bep\.\s*\d+\b|\bpodcast-?folge|\bpodcast\s*#\d+|^#\d{1,4}\s/i;

/** Programmzeitschriften/TV-Guides (tele.at, 26.11.2026) */
export const TV_GUIDE_SOURCE = /tele\.at|tv-?programm|tv-?guide|tvspielfilm|tv spielfilm|tv-?today|tv-?media|h(?:ö|oe)rzu|prisma\.de|klack\.de|tvmovie|tv movie|tv digital/i;
/** Programmhinweise im Titel: "(zeitversetzt)", "(Wiederholung)", "(Livestream)" */
const TV_PROGRAM_MARK = /\((?:zeitversetzt|wiederholung|livestream|live-?stream|replay|übertragung)\)/i;

/**
 * Liveticker-Seiten ("… Liveticker", "LIVE: A – B") – die Seite hat ihren eigenen Ticker (BILD 06.10., Sky 26.11.).
 * Einzelne Ticker-Ereignisse "Tor – 1:0 Petar Sucic (57./Elfmeter) | INT-STU" (Sky Sport Austria, 25.11.).
 * Kroatisch: "Uživo: A – B", "… uživo" als Seitenüberschrift.
 */
export const LIVETICKER =
  /live-?ticker|live-?blog|^live\s*[:|]\s*[^:]{3,60}\s[-–—]\s[^:]{3,60}$|^u[zž]ivo\s*[:|]\s*[^:]{3,60}\s[-–—]\s[^:]{3,60}$|^(?:tor|gelbe karte|gelb-?rote karte|rote karte|elfmeter|wechsel)\s+[-–—]\s|\|\s*[a-z]{2,4}-[a-z]{2,4}\s*$/i;

/** "Wo läuft …"-Serviceartikel und TV-/Stream-Hinweise (FR 24.11., ZDF 25.11., WDR 21.11., KarloBag 25.11.) */
export const TVGUIDE =
  /\blive im (?:free-?)?tv\b|\bim (?:free-?)?tv und (?:im )?(?:live-?)?stream\b|\bhier sehen sie\b|\bwo l(?:ä|ae)uft\b|\bwer (?:zeigt|überträgt|uebertraegt)\b|\b(?:heute|morgen|jetzt) im (?:free-?)?tv\b|\bim (?:free-?)?tv am\b|\b(?:anstoß|anstoss|anpfiff|uhrzeit)\b.{0,20}\btv-?(?:ü|ue)bertragung\b|\btv-?(?:ü|ue)bertragung (?:auf|bei|im|in der)\b|\bgdje gledati\b|\bu kojem programu\b|\bizravni prijenos\b|\bTV-Programm\b|,\s*\d{1,2}\.\s*(?:\d{1,2}\.|j(?:ä|a)nner|januar|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember)\s*(?:(?:ab\s*)?\d{1,2}[:.]\d{2}\s*(?:uhr\s*)?)?live\s*$/iu;
/** Programmeintrag "Wettbewerb: A - B, Highlights|live|zeitversetzt" (ZDF 25.11., sport.ORF.at 05.12.) */
const PROGRAM_ENTRY = /^[^:]{3,70}:\s*[^,:]{3,50}\s[-–—]\s[^,:]{3,50},\s*(?:highlights|live|zeitversetzt|zusammenfassung|wiederholung|re-?live|ganzes spiel)\s*$/i;
/** Reine Begegnungs-Überschrift "Wettbewerb: A - B" ohne Ergebnis und ohne Aussage (Programm-/Spielplaneintrag) */
const FIXTURE_RX = /^[^:,|]{3,70}:\s*([^,:|\d]{3,40})\s[-–—]\s([^,:|\d]{3,40})$/u;
const FIXTURE_ENTRY = { test: (t: string) => { const m = FIXTURE_RX.exec(t); return !!m && looksLikeTeamName(m[1]) && looksLikeTeamName(m[2]); } };
/** Termineintrag "26.11. — UEFA Europa League: Dinamo Zagreb — Bayer 04 Leverkusen" (WDR) */
const SCHEDULE_ENTRY = /^\d{1,2}\.\d{1,2}\.(?:\d{2,4})?\s*[—–-]\s*[^:]{3,60}:\s*.{3,50}\s[—–-]\s.{3,50}$/;

/**
 * Livestream-/Übertragungs-/Relive-Seiten der Sender (ZDF, ORF, ARD …): Titel nennen nur Wettbewerb, ggf. Runde,
 * die Begegnung und ggf. Datum/Programm-Marker – ohne Meldung. Google News liefert den og:title, der sich je Seite
 * unterscheidet. Bisher erkannt nur "Wettbewerb: A - B, <Datum> live" (ZDF 25.11.2026). Durchgelassen wurden u. a.
 * "Handball-EM 2026 der Frauen: Hauptrunde, Kroatien - Deutschland, 15. Dezember" (ZDF, live 14.12.2026 auf /, /news, /sport;
 * Seite …/hauptrunde-kroatien-deutschland-15-dezember-2026-livestream-100, Text "Verfolgen Sie hier das Spiel …"),
 * "…: Ungarn - Dänemark 14. Dezember live", "…: Hauptrunde, Montenegro - Norwegen live",
 * "Handball-EM der Frauen 2026 live: Kroatien - Niederlande im Stream", "…: Frankreich - Polen im Relive".
 *
 * Allgemeines Muster: "<Wettbewerb>: [<Runde>, ] A - B [,| ][<Datum>] [live|relive|im Stream|Highlights …]"
 * bzw. ohne Doppelpunkt "<Wettbewerb>, <Runde> - A - B relive". Verlangt wird mindestens ein Programm-Merkmal
 * (Rundenangabe, Datum oder Marker), sonst bleibt es bei der Begegnungs-Überschrift (fixture_page).
 * Beide Seiten der Begegnung müssen Teamnamen sein (keine Verben/Kleinschreibung), damit echte Meldungen wie
 * "Davis Cup 2026 heute live: Alexander Zverev holt dritten Sieg - Deutschland schlägt Kroatien mit 3:1" bleiben.
 */
const BC_MONTH = String.raw`(?:j(?:ä|a)nner|januar|februar|m(?:ä|ae)rz|april|mai|juni|juli|august|september|oktober|november|dezember|\d{1,2}\.)`;
const BC_DATE = String.raw`\d{1,2}\.\s*${BC_MONTH}(?:\s*20\d{2})?`;
const BC_PHASE = String.raw`(?:(?:vor|haupt|zwischen|gruppen|final|platzierungs)runde|gruppenphase|achtelfinale|viertelfinale|halbfinale|(?:kleines\s+)?finale|spiel um platz \d+|\d+\.\s*(?:spieltag|runde)|gruppe\s+[a-h]\b)`;
const BC_MARK = String.raw`(?:live(?:-?stream)?|re-?live|highlights|zusammenfassung|zeitversetzt|wiederholung|(?:im|als)\s+(?:live-?)?(?:livestream|stream|re-?live))`;
const BC_COLON = new RegExp(
  String.raw`^([^:|]{3,90}):\s*(?:(${BC_PHASE})(?:\s*,\s*${BC_PHASE})*\s*,?\s+)?(.+?)\s+[-–—]\s+(.+?)(?:(?:\s*,\s*|\s+)(${BC_DATE}))?(?:(?:\s*,\s*|\s+)(${BC_MARK}))?\s*$`,
  "iu"
);
const BC_DASH = new RegExp(
  String.raw`^([^:|]{3,60}?),\s*(${BC_PHASE})\s+[-–—]\s+(.+?)\s+[-–—]\s+(.+?)(?:\s+(${BC_DATE}))?\s+(${BC_MARK})\s*$`,
  "iu"
);
const BC_PREFIX_MARK = new RegExp(String.raw`\b(?:live(?:-?stream)?|re-?live)\b|\bim\s+(?:live-?)?(?:stream|re-?live)\b`, "i");
export function isBroadcastPage(title: string): boolean {
  const t = title.replace(/\s+/g, " ").trim();
  const m = BC_COLON.exec(t) ?? BC_DASH.exec(t);
  if (!m) return false;
  const [, prefix, phase, a, b, date, mark] = m;
  if (!looksLikeTeamName(a) || !looksLikeTeamName(b)) return false;
  if (BC_DASH.test(t) && !BC_COLON.test(t)) return true;
  return !!(phase || date || mark || BC_PREFIX_MARK.test(prefix));
}

/** Ticket-Seiten: Goal.com "Tickets für A gegen B: Preise, Spielinfos, Last-Minute-Angebote" */
const TICKET = /^tickets? (?:f[uü]r|for)\b|last-minute-angebote|tickets?.{0,20}preise|\bulaznice\b.{0,30}\b(?:prodaj|cijen|kupi)/iu;
/** Kader-/Aufstellungsseiten: sport.de "… - Fußball - Kader 2027/2028", BILD "A gegen B Aufstellung - Nations League …", kicker.ch "Torhüter NK Varazdin | 1. HNL 2026/27" */
const SQUAD =
  /[-–|]\s*(?:fu(?:ß|ss)ball\s*[-–|]\s*)?kader\s+20\d{2}\/(?:20)?\d{2}\s*$|\|\s*1\.\s*hnl\s+20\d{2}\/\d{2,4}\s*$|^aufstellung\s|\bgegen\b.{3,60}\baufstellung\s*[-–|]|^(?:kader|aufstellung|sastav)\s*[:–-]|\bsastav(?:i)?\s+(?:za|i)\b.{0,40}\b(?:raspored|utakmic)/iu;
/** Ergebnis-/Spielplan-/Tabellenseiten: sportschau "… - Ergebnisse - 2. Gruppenspieltag - 2027"; Forza "A - B, 1st HNL 2027, Croatia" */
const RESULT_PAGE =
  /\s[-–|]\s(?:ergebnisse?|spielplan|tabelle|aufstellungen?|statistiken?|rezultati|raspored|poredak|tablica)\s[-–|]\s[^-–|]{0,40}(?:spieltag|runde|kolo)\b|^[^,]{3,60} [-–] [^,]{3,60}, [^,]{0,20}\b(?:hnl|liga|league|cup|kup|division)\b[^,]{0,20} 20\d{2}(?:\/\d{2,4})?, [\p{L} ]{3,30}$|^(?:ergebnisse?|spielplan|tabelle|spieltag|rezultati|raspored|poredak)\s*[:–-]\s/iu;
/** Statistik-/Vergleichsseiten: weltfussball "Hajduk Split - St. Truiden: Direkter Vergleich & Bilanz"; LigaInsider "Wer punktet besser | A VS B" */
const COMPARISON =
  /^wer punktet besser\b|:\s*direkter vergleich\b|\bdirekter vergleich\s*(?:&|und)\s*bilanz\b|\bhead[- ]to[- ]head\b|\bh2h\b|\bwer ist besser\b.*\bvs\.?\b|\bvergleich\b.{0,30}\b(?:stats|statistik|bilanz)\b|\busporedba\s+(?:igra[cč]a|momčadi)\b|\bwer gewinnt\b.{0,40}\b(?:prognose|tipp)\b/iu;
/**
 * Statistik-/Aufstellungs-Datenseiten: "Aufstellungen & Statistiken", "Spielstand, Aufstellungen, Statistik, Bilanz und Tabelle",
 * "Spielstatistik | A - B", "Saison-Stats …". Ein einzelnes Wort ("Statistiken sind egal", "die offiziellen Aufstellungen") genügt nicht.
 */
const STATS_WORD = /\b(?:aufstellungen?|statistik(?:en)?|spielstatistik|spielschema|stats|spielerprofil)\b/giu;
const STATS_COMPANION = /\b(?:ergebnis(?:se)?|tabelle|bilanz|spielstand|kader|vorlagen|eins(?:ä|a)tze|saison(?:-stats)?|spielplan|live-ergebnisse|r(?:ü|u)ckennummern|anstoßzeit|spieldaten|aufstellungen?|statistik(?:en)?)\b/iu;
function isStatsPage(title: string): boolean {
  const hits = title.match(STATS_WORD) ?? [];
  if (hits.length === 0) return false;
  if (/^(?:spielstatistik|spielschema)\b/i.test(title)) return true;
  if (hits.length >= 2) return true;
  const rest = title.replace(STATS_WORD, " ");
  return STATS_COMPANION.test(rest);
}
/** Nur Teamnamen? Jedes Wort großgeschrieben/Zahl (oder Verbindungswort "de", "van" …), höchstens 5 Wörter ("NK Osijek", "Bayer 04 Leverkusen") */
const CONNECTOR = new Set("de da di del della van von der den la le el al and und of the fc nk hnk".split(" "));
export function looksLikeTeamName(s: string): boolean {
  const words = s.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 5) return false;
  return words.every((w) => /^[\p{Lu}\d]/u.test(w) || CONNECTOR.has(w.toLowerCase()));
}
/** Meldungslose Kurzseiten: nur zwei Teamnamen ("NK Osijek - NK Rudes") */
const STUB_RX = /^([\p{L}\d .']{3,40}) [-–] ([\p{L}\d .']{3,40})$/u;
/** Auch "A vs B - Wettbewerb" (OneFootball "HNK Hajduk Split vs NK Mladost Zdralovi - Hrvatski kup") */
const STUB_VS = /^(.{3,50}?) vs\.? (.{3,50}?)(?: [-–] (.{3,40}))?$/u;
export const STUB = {
  test: (t: string) => {
    const m = STUB_RX.exec(t);
    if (m && looksLikeTeamName(m[1]) && looksLikeTeamName(m[2])) return true;
    const v = STUB_VS.exec(t);
    return !!v && looksLikeTeamName(v[1]) && looksLikeTeamName(v[2]) && (!v[3] || v[3].split(" ").length <= 4);
  },
};

/** URL-Muster (nur bei direkten Links, Google-News-Links sind Weiterleitungen) */
const URL_PATTERNS: Array<[PageType, RegExp]> = [
  ["liveticker", /\/(?:live-?ticker|live-?blog|ticker)(?:\/|-|\.|$)|\/live\/[a-z0-9-]+-vs?-[a-z0-9-]+/i],
  ["tv_listing", /\/(?:tv-?programm|tv-?guide|sendung|programm|wo-laeuft|wo-l%c3%a4uft)(?:\/|-|\.|$)/i],
  ["ticket_page", /\/(?:tickets?|karten|ulaznice)(?:\/|-|\.|$)/i],
  ["squad_page", /\/(?:kader|aufstellung(?:en)?|squad|lineups?|sastav)(?:\/|-|\.|$)/i],
  ["table_page", /\/(?:tabelle|standings|table|poredak|ljestvica)(?:\/|-|\.|$)/i],
  ["fixture_page", /\/(?:spielplan|fixtures|raspored|termine)(?:\/|-|\.|$)/i],
  ["result_page", /\/(?:ergebnisse|results|rezultati)(?:\/|-|\.|$)/i],
  ["comparison", /\/(?:vergleich|h2h|head-to-head|usporedba|direkter-vergleich)(?:\/|-|\.|$)/i],
  ["podcast", /\/(?:podcasts?|episode|folge)(?:\/|-|\.|$)/i],
];

export function classifyPage({ title, source, url }: PageInput): PageType | null {
  const src = source ?? "";
  if (PODCAST_SOURCE.test(src) || PODCAST_TITLE.test(title)) return "podcast";
  if (DATA_SITE_SOURCE.test(src)) return "data_site";
  if (TV_GUIDE_SOURCE.test(src) || TV_PROGRAM_MARK.test(title) || SCHEDULE_ENTRY.test(title) || PROGRAM_ENTRY.test(title)) return "tv_listing";
  if (/^(?:tor|gelbe karte|gelb-?rote karte|rote karte|elfmeter|wechsel)\s+[-–—]\s|\|\s*[a-z]{2,4}-[a-z]{2,4}\s*$/i.test(title)) return "ticker_event";
  if (LIVETICKER.test(title)) return "liveticker";
  if (isBroadcastPage(title)) return "broadcast_page";
  if (TVGUIDE.test(title)) return /wo l(?:ä|ae)uft|hier sehen sie|wer (?:zeigt|überträgt)/i.test(title) ? "service_howto_watch" : "tv_listing";
  if (TICKET.test(title)) return "ticket_page";
  if (SQUAD.test(title)) return "squad_page";
  if (COMPARISON.test(title)) return "comparison";
  if (isStatsPage(title)) return "stats_page";
  if (RESULT_PAGE.test(title)) return /tabelle|poredak|tablica/i.test(title) ? "table_page" : "result_page";
  if (FIXTURE_ENTRY.test(title)) return "fixture_page";
  if (STUB.test(title)) return "stub";
  if (url) {
    let path = "";
    try {
      const u = new URL(url);
      // Google-News-Weiterleitungen enthalten keinen Artikelpfad
      if (u.hostname !== "news.google.com") path = u.pathname;
    } catch {
      /* ungültige URL ignorieren */
    }
    if (path) for (const [type, rx] of URL_PATTERNS) if (rx.test(path)) return type;
  }
  return null;
}
