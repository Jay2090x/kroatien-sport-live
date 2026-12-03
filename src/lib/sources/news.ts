import { cachedSource, REVALIDATE, type Sourced } from "../cache";
import { fetchText } from "../http";
import { HRT_SPORT_CATEGORIES, isCroatianHeadline, type Sport } from "../sport-meta";
import type { Lang } from "../i18n";
import { parseRss } from "./rss";
import { detectLang } from "../lang-detect";

/**
 * Schlagzeilen (nur Titel + Quelle + Zeit + Link zum Original, Originalsprache).
 * Quellen: HRT-Sport-RSS (HR), Google-News-RSS-Suchen (DE + HR).
 * Nur Meldungen mit Bezug zu kroatischen Athleten/Teams.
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
}

export type NewsTag = "derby" | "transfer" | "vatreni" | "ufc" | "boxing" | "injury" | "record";

const HRT_FEED = "https://feed.hrt.hr/sport/page.xml";
const g = (q: string, lang: "de" | "hr") =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&${
    lang === "de" ? "hl=de&gl=AT&ceid=AT:de" : "hl=hr&gl=HR&ceid=HR:hr"
  }`;

const GOOGLE_FEEDS: Array<{ url: string; lang: Lang; football: boolean }> = [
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
const EXCLUDE =
  /statistiken|spielschema|aufstellungen|live-updates|kader (&|und) aufstellung|weitere spiele|\btipp\b|prognose|futsal|\bu-?1[5-9]\b|\bu-?2[01]\b|junior|kadet|transfermarkt|fussballdaten|saison-stats|ligavergleich|spielerprofil|ora[sš]je|negotin|formula|horoskop|kladionic|quote[n]? |wett|\bfilm\b|kino\b|schauspiel|oscar|netflix|dokumentar/i;

/**
 * Spam/Stream-Seiten: Sonderzeichen-Müll (z. B. "^@+$^~![MAXSPORT!]HRT 2] … Nogomet Uživo Fudbal"),
 * "live gucken"-Köder, kyrillische Quellen, Stream-Köder wie "!$>[LIVE!#Ansehen]* Kroatien England …" (13.11.2026)
 * von fremden Seiten mit japanischem/chinesischem Quellnamen (z. B. "日本取引所グループ")
 */
const SPAM =
  /\[\[|\]\]|==|'''|\+~|[\^~@$][\^~@$+!\[\]]{2,}|[\^~@$+!\[\]]{2,}[\^~@$]|\[[^\]]*!\]|u[zž]ivo prijenos gledati|gledati online|live ?stream|stream kostenlos|free live|\bfudbal\b.*\bu[zž]ivo\b|\bu[zž]ivo\b.*\bfudbal\b|[!$>][!$>]+\[|\[live!|ansehen\]|\p{Script=Cyrillic}|\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/iu;

/**
 * Maschinell übersetzte Aggregator-Seiten ohne eigene Redaktion (z. B. Vietnam.vn: "Luka Modric ist
 * verletzt und wird den Rest der Saison verpassen" am 03.11.2026, obwohl Modrić laut Milan-Berichten
 * fit ist). Solche Meldungen lassen sich nicht prüfen und kommen nicht in den Feed.
 * Ebenso von Google maschinell übersetzte Titel italienischer Regionalzeitungen: L'Unione Sarda tauchte
 * am 17.11.2026 mit "Luka Modric unterzieht sich einer Operation wegen eines Jochbeinbruchs." und
 * frischem Datum auf – die Meldung stammt vom 27.04.2026 ("Frattura allo zigomo per Luka Modric"),
 * Modrić spielte am 15.11.2026 90 Minuten gegen Tschechien.
 */
// Podcast-Verzeichnisse liefern Episodentitel statt Meldungen (20.11.2026: Howl.Link
// "Roberto Soldic kämpft wieder UFC, Max Holzer Statement und wieso nichts zu …")
// TV-Programmzeitschriften liefern Sendungseinträge statt Meldungen (26.11.2026: tele.at
// "Handball Damen Europameisterschaft 2026: Österreich - Kroatien" unter den Sport-Schlagzeilen).
export const TV_GUIDE_SOURCE = /tele\.at|tvspielfilm|tv spielfilm|tv-?today|tv-?media|h(?:ö|oe)rzu|prisma\.de|klack\.de|tvmovie|tv movie|tv digital/i;
// Ebenso indonesische Regionalportale mit maschinell übersetzten deutschen Titeln (27.11.2026: SuaraGarut.ID
// "Leverkusen trifft erstmals auf Dinamo Zagreb und ehrt Kroaten-Legenden").
// FuPa = deutsches Amateurfußball-Portal: "Soldic (16) glänzt erneut – Schwabenritter & Landsberg holen
// Heimremis" (live 29./30.11.2026) stand als 🥋 UFC unter den Sport-Schlagzeilen – ein Amateurkicker, nicht Roberto Soldić.
const UNRELIABLE_SOURCE = /suara[a-z]*\.id|\bsuara\b|vietnam\.vn|baomoi|vietnamplus|vtc\.vn|znews|24h\.com\.vn|unione ?sarda|howl\.link|podtail|podbean|podcasts\.apple|spreaker|\bfupa\b/i;

/**
 * Namensvettern beobachteter Sportler: KarloBag.eu "Lana Stanišić wechselt von Face TV zu Arena Sport 2026"
 * (live 29./30.11.2026) stand als "Transfer" im Fußball-Feed – eine TV-Moderatorin, nicht Josip Stanišić.
 * Solche Erwähnungen zählen nicht als Bezug (Titel wird ohne sie geprüft).
 */
const NAMESAKE = /\blana\s+stani[sš]i[cć]\p{L}*/giu;
/**
 * "Soldić" ohne Kampfsport-Bezug ist nicht Roberto Soldić (UFC): NN.de "Top-Talent Soldic in der Warteschleife:
 * Kann ein 16-Jähriger die Club-Offensive beleben?" (live 03.12.2026 als 🥋 UFC unter Sport-Schlagzeilen, ein
 * Nachwuchsfußballer), zuvor FuPa "Soldic (16) glänzt erneut …" (29./30.11.). Steht neben dem Namen Fußball-/
 * Nachwuchs-Kontext und kein Kampfsport-Wort (oder Vorname Roberto), zählt der Name nicht.
 */
const SOLDIC = /\bsoldi[cć]\p{L}*/giu;
const COMBAT_CONTEXT =
  /\broberto\b|\bufc\b|\bmma\b|\bksw\b|\bone\s+(?:fc|championship)\b|oktagon|octagon|\bk\.?\s?o\.?\b|knock-?out|nokaut|kampf|k[äa]mpf|fight|borb|borac|borilač|borilac|weltergewicht|mittelgewicht|welterweight|middleweight|cage|kavez/iu;
const SOLDIC_FOOTBALL_CONTEXT =
  /talent|j[äa]hrig|\(\d{1,2}\)|offensive|defensive|\bclub|verein|\btor(e|jäger)?\b|fu(ß|ss)ball|nogomet|\bliga\b|bundesliga|\bfc[nb]?\b|\bfcn\b|kicker|nachwuchs|\bu-?\d{2}\b|remis|st[üu]rmer|mittelfeld|verteidiger|startelf|trainer|kader|elf\b/iu;
export function withoutNamesakes(title: string): string {
  let t = title.replace(NAMESAKE, " ");
  if (SOLDIC.test(t) && !COMBAT_CONTEXT.test(t) && SOLDIC_FOOTBALL_CONTEXT.test(t)) t = t.replace(SOLDIC, " ");
  SOLDIC.lastIndex = 0;
  return t;
}

/**
 * Video-Reuploads fremder Kanäle (z. B. "A - B | Highlights 3. Liga | MAGENTA SPORT Kovacic (9nvLDcUBHQ)"):
 * zwei oder mehr " | "-Trenner oder eine angehängte YouTube-ID in Klammern. Solche Titel
 * erwähnen einen kroatischen Namen oft nur als Schlagwort und gehören nicht in den Feed.
 */
const REUPLOAD = /\s\|\s[^|]*\s\|\s|\((?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{9,12}\)\s*$/;

/**
 * Liveticker-Seiten (z. B. BILD "Kroatien gegen Spanien Liveticker - Nations League …") sind keine
 * Meldungen: Google News indexiert sie oft Tage nach dem Spiel neu (21.10. für das Spiel vom 06.10.).
 * Die Seite hat einen eigenen Live-Ticker.
 */
/** Spiel-Stubseiten ohne Meldung, z. B. "NK Osijek - NK Rudes" (nur zwei Teamnamen) */
const STUB = /^[\p{L}\d .']{3,40} [-–] [\p{L}\d .']{3,40}$/u;

/**
 * Ebenso Live-Seiten im Format "LIVE: A – B" (Sky Sport Austria, live 26.11.2026 morgens:
 * "LIVE: Dinamo Zagreb – Bayer 04 Leverkusen", "LIVE: Hajduk Split – St. Truidense" – beide Spiele
 * erst am Abend, die Seiten enthalten nur den leeren Ticker) und einzelne Ticker-Ereignisse wie
 * "Tor – 1:0 Petar Sucic (57./Elfmeter) | INT-STU" (Sky Sport Austria, 25.11.2026).
 */
export const LIVETICKER =
  /live-?ticker|^live\s*[:|]\s*[^:]{3,60}\s[-–—]\s[^:]{3,60}$|^(?:tor|gelbe karte|gelb-?rote karte|rote karte|elfmeter|wechsel)\s+[-–—]\s|\|\s*[a-z]{2,4}-[a-z]{2,4}\s*$/i;

/**
 * Wien/Vienna darf nirgends auf der Seite stehen (Wunsch der Betreiberin) – Schlagzeilen und Clip-Titel,
 * die die Stadt nennen, fallen weg, z. B. HRT "CROVOX Vienna 2026: Erstes Festival kroatischer Stimmen
 * vorgestellt" (Musik & Film, 24.11.2026). Erkennt Wien/Wiener/Vienna und kroatisch Beč/Beča/Beču/bečki ….
 */
const VIENNA_RX = /(?<![\p{L}\d])(?:wien(?:er|erin|erinnen|s)?|vienna|viennese|beč(?:a|u|om|k[aeiou]\p{L}*)?)(?![\p{L}\d])/iu;
export function mentionsVienna(text: string): boolean {
  return VIENNA_RX.test(text);
}

/**
 * "Wo läuft …"-Serviceartikel zu einem kommenden Spiel (TV-/Stream-Hinweise, keine Meldung), z. B.
 * Frankfurter Rundschau "Dinamo Zagreb gegen Bayer 04 Leverkusen live im TV und Stream: Hier sehen Sie
 * die Europa League" (24.11.2026, stand als neueste Fußball-Schlagzeile ganz oben).
 * Ebenso Livestream-Programmseiten der Sender im Format "Wettbewerb: A - B, <Datum> live", z. B. ZDF
 * "Frauenhandball-EM: Kroatien - Niederlande, 8. Dezember live" (live 25.11.2026 unter den Sport-Schlagzeilen),
 * und Programmhinweise wie "Fußball heute im TV am Donnerstag, 26.11.: Leverkusen fordert Dinamo Zagreb" oder
 * "Gorica gegen Dinamo: Anstoß und TV-Übertragung auf HRT 2" (beide 25.11.2026).
 */
export const TVGUIDE =
  /\blive im (?:free-?)?tv\b|\bim (?:free-?)?tv und (?:im )?(?:live-?)?stream\b|\bhier sehen sie\b|\bwo l(?:ä|ae)uft\b|\bwer (?:zeigt|überträgt|uebertraegt)\b|\b(?:heute|morgen|jetzt) im (?:free-?)?tv\b|\bim (?:free-?)?tv am\b|\b(?:anstoß|anstoss|anpfiff|uhrzeit)\b.{0,20}\btv-?(?:ü|ue)bertragung\b|\btv-?(?:ü|ue)bertragung (?:auf|bei|im|in der)\b|,\s*\d{1,2}\.\s*(?:\d{1,2}\.|j(?:ä|a)nner|januar|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember)\s*(?:(?:ab\s*)?\d{1,2}[:.]\d{2}\s*(?:uhr\s*)?)?live\s*$/iu;

/**
 * Spieldaten-, Ticket- und Spielplan-Seiten ohne Meldung, die Google News Tage später mit frischem
 * Datum neu indexiert (19.11.2026):
 * - BILD "England gegen Kroatien Aufstellung - Nations League A Gruppe 3 2026/2027" (Spiel vom 12.11.)
 * - sport.de "Aufstellung Kroatien - Deutschland 3:2 | November, U21 Testspiele 2026"
 * - Goal.com "Tickets für Hajduk Split gegen FC Nordsjaelland: Preise, Spielinfos, Last-Minute-Angebote …"
 * - Forza Football "Lokomotiva Zagreb - Rudeš, 1st HNL 2027, Croatia" (Spiel vom 06.11.)
 * Kader-/Positionsseiten (20.11.2026):
 * - sport.de "⚽ Hajduk Split - Fußball - Kader 2027/2028"
 * - kicker.ch "Torhüter NK Varazdin | 1. HNL 2026/27"
 * Fantasy-Vergleichsseiten (26.11.2026): LigaInsider "Wer punktet besser | Josip Stanišić VS Chris Führich"
 * Statistik-Vergleichsseiten (27.11.2026): weltfussball.de "Hajduk Split - Sint-Truidense VV: Direkter Vergleich & Bilanz"
 * Ergebnis-/Spieltagsseiten (29.11.2026): sportschau.de "Fußball Nations League C Frauen: Kroatien gegen Gibraltar -
 *   Ergebnisse - 2. Gruppenspieltag - 2027" (Datenseite, stand mit Vatreni-Etikett im Fußball-Feed)
 */
// TV-/Programmhinweise im Format "26.11. — UEFA Europa League: Dinamo Zagreb — Bayer 04 Leverkusen"
// (WDR, 21.11.2026) sind Termineinträge, keine Meldungen.
export const MATCHPAGE =
  /^\d{1,2}\.\d{1,2}\.(?:\d{2,4})?\s*[—–-]\s*[^:]{3,60}:\s*.{3,50}\s[—–-]\s.{3,50}$|[-–|]\s*(?:fu(?:ß|ss)ball\s*[-–|]\s*)?kader\s+20\d{2}\/(?:20)?\d{2}\s*$|\|\s*1\.\s*hnl\s+20\d{2}\/\d{2,4}\s*$|^aufstellung\s|\bgegen\b.{3,60}\baufstellung\s*[-–|]|^tickets? (f[uü]r|for)\b|last-minute-angebote|tickets?.{0,20}preise|^wer punktet besser\b|:\s*direkter vergleich\b|\bdirekter vergleich\s*(?:&|und)\s*bilanz\b|\s[-–|]\s(?:ergebnisse?|spielplan|tabelle|aufstellungen?|statistiken?)\s[-–|]\s[^-–|]{0,40}spieltag\b|^[^,]{3,60} [-–] [^,]{3,60}, [^,]{0,20}\b(?:hnl|liga|league|cup|kup|division)\b[^,]{0,20} 20\d{2}(\/\d{2,4})?, [\p{L} ]{3,30}$/iu;

/**
 * Mehrdeutige Spielernamen: "Budimir" ist auch Vor- und Familienname anderer Personen – Portal.hr
 * "Budimir: Die Sanierung der Pfeiler der Pelješac-Brücke soll im Frühjahr beginnen …" (28.11.2026) stand
 * im Fußball-Feed und unter den Sport-Schlagzeilen. Solche Namen zählen nur als Fußballbezug mit Vorname
 * ("Ante Budimir") oder weiterem Fußball-Stichwort im Titel.
 */
const AMBIGUOUS_NAME = /(?<!ante\s)budimir\p{L}*/giu;
const FOOTBALL_CONTEXT = /\btor(?:e|es)?\b|treffer|trifft|st(?:ü|ue)rmer|osasuna|la ?liga|\bgol\p{L}*|napada[cč]|elfmeter|penal|\bspiel|utakmic|\bmatch/iu;
export function footballRelevant(title: string): boolean {
  if (FOOTBALL.test(title.replace(AMBIGUOUS_NAME, " "))) return true;
  return FOOTBALL.test(title) && FOOTBALL_CONTEXT.test(title);
}

/** Datum im Titel (z. B. "29.09.2026") deutlich vor dem Veröffentlichungstag → alte Meldung */
export function titleDateTooOld(title: string, publishedIso: string, maxDays = 2): boolean {
  const m = title.match(/\b(\d{1,2})\.(\d{1,2})\.(20\d{2})\b/);
  if (!m) return false;
  const d = Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return Date.parse(publishedIso) - d > (maxDays + 1) * 86400000;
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

function fold(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
}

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

/** Englische Titel aussortieren (Anzeige nur DE/HR): mindestens 2 typisch englische Wörter. */
const EN_WORDS = /\b(the|and|of|his|her|with|for|following|after|from|will|is|at|to|open|talks|next|fight|wins?|says)\b/gi;
export function looksEnglish(title: string): boolean {
  return (title.match(EN_WORDS) ?? []).length >= 2 && !/[čćžšđäöüß]/i.test(title);
}

function sportOf(title: string, fallback: Sport | "other"): Sport | "other" {
  for (const [s, rx] of SPORT_RX) if (rx.test(title)) return s;
  return fallback;
}

function norm(s: string): string {
  return fold(s).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}
function tokens(s: string): Set<string> {
  return new Set(norm(s).split(" ").filter((t) => t.length > 2));
}
function similar(a: Set<string>, b: Set<string>): boolean {
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = a.size + b.size - inter;
  return union > 0 && inter / union >= 0.5;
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

async function loadHrt(): Promise<NewsItem[]> {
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
    if (!iso || EXCLUDE.test(it.title) || mentionsVienna(it.title)) continue;
    if (withoutNamesakes(it.title) !== it.title && !CROATIAN.test(withoutNamesakes(it.title))) continue;
    let sport: Sport | "other" | null = null;
    if (path === "hrvatski-nogomet") sport = "football";
    else if (path === "medunarodni-nogomet") sport = CROATIAN.test(it.title) ? "football" : null;
    else if (HRT_SPORT_CATEGORIES[path]) {
      // andere Sportarten: nur mit kroatischem Bezug (Stichwortliste)
      if (isCroatianHeadline(it.title)) sport = sportOf(it.title, HRT_SPORT_CATEGORIES[path]);
      else if (footballRelevant(it.title) && CROATIAN.test(it.title)) sport = "football";
    }
    if (!sport) continue;
    out.push(make(it.title, it.link, "HRT Sport", iso, "hr", sport));
  }
  return out;
}

async function loadGoogle(feed: (typeof GOOGLE_FEEDS)[number]): Promise<NewsItem[]> {
  const items = parseRss(await fetchText(feed.url));
  const out: NewsItem[] = [];
  for (const it of items) {
    const iso = toIso(it.pubDate);
    if (!iso) continue;
    const source = it.source?.trim() || "Google News";
    // Google hängt " - Quelle" an den Titel an
    let title = it.title;
    if (it.source && title.endsWith(` - ${it.source}`)) title = title.slice(0, -(it.source.length + 3)).trim();
    if (EXCLUDE.test(title) || EXCLUDE.test(source) || UNRELIABLE_SOURCE.test(source) || TV_GUIDE_SOURCE.test(source) || looksEnglish(title)) continue;
    if (SPAM.test(title) || SPAM.test(source) || REUPLOAD.test(title) || LIVETICKER.test(title) || TVGUIDE.test(title) || mentionsVienna(title) || MATCHPAGE.test(title) || titleDateTooOld(title, iso)) continue;
    if (STUB.test(title)) continue;
    const rel = withoutNamesakes(title);
    if (!CROATIAN.test(rel) && !isCroatianHeadline(rel)) continue;
    let sport: Sport | "other";
    if (feed.football) {
      if (!footballRelevant(rel)) continue;
      // Basketball-Ergebnis (z. B. "Zadar - Dinamo Zagreb 87:61") ist kein Fußball
      if (/\b\d{2,3}\s*:\s*\d{2,3}\b/.test(title)) continue;
      sport = "football";
    } else {
      sport = sportOf(rel, "other");
      if (sport === "other") continue;
    }
    // Sprache des Titels prüfen: Google liefert in hl=de auch kroatische/englische Titel und umgekehrt
    const det = detectLang(title);
    if (det === "en") continue;
    // Nicht erkennbar (null) und typische Wörter anderer Sprachen (z. B. Indonesisch, Spanisch, Italienisch, Französisch) → nicht übernehmen
    if (det === null && OTHER_LANG.test(title)) continue;
    const lang = det ?? feed.lang;
    out.push(make(title, it.link, source, iso, lang, sport));
  }
  return out;
}

/** Funktionswörter anderer Sprachen, die in deutschen/kroatischen Titeln praktisch nie vorkommen. */
const OTHER_LANG =
  /\b(yang|lewat|dengan|untuk|tidak|samakan|skor|cetak|menang|kalah|el|los|las|del|que|con|por|para|il|della|delle|dello|che|per|nel|gli|une|les|avec|pour|dans|sur|os|não|uma|una|sul|cosa|succede|ecco|quando|abbiamo|voluto|guardare|anche|sono|questo|questa|perch[eé]|siamo|ancora|rigorista)\b/i;

/** Duplikate entfernen (gleiche URL oder sehr ähnlicher Titel; HRT bevorzugt). */
export function dedupeNews(all: NewsItem[]): NewsItem[] {
  const sorted = [...all].sort((a, b) =>
    a.source === "HRT Sport" && b.source !== "HRT Sport"
      ? -1
      : b.source === "HRT Sport" && a.source !== "HRT Sport"
        ? 1
        : Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
  );
  const kept: Array<{ item: NewsItem; tok: Set<string> }> = [];
  for (const item of sorted) {
    const tok = tokens(item.title);
    if (tok.size === 0 || kept.some((k) => k.item.url === item.url || similar(k.tok, tok))) continue;
    kept.push({ item, tok });
  }
  return kept.map((k) => k.item);
}

const H = 3600_000;

/** Spielernamen (gefaltet) für Themen-Vielfalt: höchstens PER_PLAYER Meldungen pro Spieler. */
const PLAYERS = [
  "modric", "gvardiol", "kovacic", "kramaric", "perisic", "livakovic", "baturina", "budimir", "sucic",
  "stanisic", "pasalic", "brozovic", "majer", "vlasic", "sosa", "soldic", "hrgovic", "plantic", "smakici",
  "zubac", "hezonja", "cilic", "dalic",
];
const PER_PLAYER = 2;
/** großgeschriebene Wörter, die kein Ereignis kennzeichnen */
const GENERIC_CAPS = new Set(
  "der die das ein eine und mit nach fur bei vor gegen news heute fussball bundesliga liga spieltag zahlen tor tore sieg spiel trainer"
    .split(" ")
);

/**
 * Vereinsnamen vereinheitlichen, damit dieselbe Partie in verschiedenen Medien erkannt wird
 * (live 28.11.2026: "Die Highlights des 2:0-Erfolgs bei Dinamo Zagreb" (Bayer04.de),
 * "Bayer gewann 0:2 gegen Dinamo Zagreb …" (Portal.hr) und "Tillman und Quansah hebeln Dinamo aus:
 * Leverkusen gewinnt …" (Kicker) standen alle drei im Fußball-Feed).
 */
const CAP_ALIAS: Record<string, string> = {
  bayer: "leverkusen", "bayer04": "leverkusen", b04: "leverkusen", werkself: "leverkusen",
  gnk: "", hnk: "",
};
/** Stadtnamen, die nur Teil des Vereinsnamens sind ("Dinamo Zagreb", "Hajduk Split") */
const CLUB_CITY: Record<string, string> = { dinamo: "zagreb", hajduk: "split" };
/** Kroatische Vereine (gefaltet) – gleicher Verein + Ergebnis oder gleicher Gegner = dasselbe Spiel */
const CRO_CLUBS = new Set(["dinamo", "hajduk", "rijeka", "osijek", "istra", "varazdin", "gorica", "lokomotiva", "slaven", "rudes"]);
/** Wettbewerbs-/Länderwörter – kein Hinweis auf denselben Gegner */
const NOT_OPPONENT = new Set(
  "hnl supersport uefa europa league conference champions liga prva kroatien hrvatska kroatische ranking"
    .split(" ")
);
/** Ergebnis "2:0", "0:2" bzw. "0-2" (Tu Futbolero) → "0-2" (Reihenfolge egal, Heim/Gast-Sicht der Medien unterschiedlich) */
function scoreOf(title: string): string | null {
  const m = title.match(/(?<![\d:]|\d[–-])(\d{1,2})\s*[:–-]\s*(\d{1,2})(?!\d|[:–-]\d)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])].sort((a, b) => a - b).join("-");
}

function playersOf(title: string): string[] {
  const t = fold(title);
  return PLAYERS.filter((p) => t.includes(p));
}
/** Eigennamen-artige Tokens (großgeschrieben, ≥ 3 Zeichen, auch Abkürzungen wie TSG) */
function capsOf(title: string): Set<string> {
  const out = new Set<string>();
  for (const w of title.match(/\p{Lu}[\p{L}\d]{2,}/gu) ?? []) {
    let f = fold(w).replace(/s$/, "");
    if (f in CAP_ALIAS) f = CAP_ALIAS[f];
    if (f && !GENERIC_CAPS.has(f)) out.add(f);
  }
  for (const [club, city] of Object.entries(CLUB_CITY)) if (out.has(club)) out.delete(city);
  return out;
}

/**
 * Gleiche Geschichte aus mehreren Medien zusammenfassen und Themen streuen:
 *  - gleicher Spieler + gemeinsamer Eigenname (Verein/Gegner) binnen 48 h → dieselbe Geschichte
 *  - mindestens 3 gemeinsame Eigennamen binnen 48 h → dieselbe Geschichte
 *  - höchstens PER_PLAYER Meldungen pro Spieler
 * Erwartet eine nach Wichtigkeit sortierte Liste; die erste Meldung je Geschichte bleibt.
 */
export function diversifyNews(ranked: NewsItem[], perPlayer = PER_PLAYER): NewsItem[] {
  const kept: Array<{ n: NewsItem; pl: string[]; caps: Set<string>; scores: Set<string>; t: number }> = [];
  const perP = new Map<string, number>();
  for (const n of ranked) {
    const pl = playersOf(n.title);
    const caps = capsOf(n.title);
    for (const p of pl) caps.delete(p);
    const score = scoreOf(n.title);
    const t = Date.parse(n.publishedAt);
    const dup = kept.find((k) => {
      if (Math.abs(k.t - t) > 48 * H) return false;
      let shared = 0;
      let sharedClub = false;
      let sharedOther = 0;
      for (const c of caps)
        if (k.caps.has(c)) {
          shared++;
          if (CRO_CLUBS.has(c)) sharedClub = true;
          else if (!NOT_OPPONENT.has(c)) sharedOther++;
        }
      const samePlayer = pl.some((p) => k.pl.includes(p));
      // gleiche Partie: gleicher kroatischer Verein + gleiches Ergebnis oder gleicher Gegner
      const sameMatch = sharedClub && ((score != null && k.scores.has(score)) || sharedOther >= 1);
      return (samePlayer && shared >= 1) || shared >= 3 || sameMatch;
    });
    if (dup) {
      // Geschichte merkt sich Namen/Ergebnis aller Meldungen (z. B. "Bayer" aus der einen, "2:0" aus der anderen)
      for (const c of caps) dup.caps.add(c);
      if (score) dup.scores.add(score);
      continue;
    }
    if (pl.some((p) => (perP.get(p) ?? 0) >= perPlayer)) continue;
    for (const p of pl) perP.set(p, (perP.get(p) ?? 0) + 1);
    kept.push({ n, pl, caps, scores: new Set(score ? [score] : []), t });
  }
  return kept.map((k) => k.n);
}

/** Aktualitätsbonus: < 6 h +3, < 12 h +2, < 24 h +1 */
function recency(n: NewsItem, now: number): number {
  const age = now - Date.parse(n.publishedAt);
  return age < 6 * H ? 3 : age < 12 * H ? 2 : age < 24 * H ? 1 : 0;
}

/**
 * Auswahl für die Anzeige:
 *  - frisch = höchstens 36 h alt; reicht das nicht für `min` Einträge, werden die
 *    jüngsten älteren (bis 7 Tage) ergänzt.
 *  - Sprache: ausschließlich Meldungen in der Seitensprache (DE bzw. HR).
 *  - Reihenfolge: Interesse + Aktualität, bei Gleichstand neuere zuerst.
 */
export function pickNews(
  pool: NewsItem[],
  { lang, now = Date.now(), max = 8, min = 6, perSport }: { lang: Lang; now?: number; max?: number; min?: number; perSport?: number }
): NewsItem[] {
  const valid = pool.filter((n) => {
    const t = Date.parse(n.publishedAt);
    return t <= now + H && now - t <= 7 * 24 * H;
  });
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

export async function loadNews(): Promise<NewsItem[]> {
  const settled = await Promise.allSettled([loadHrt(), ...GOOGLE_FEEDS.map(loadGoogle)]);
  const ok = settled.filter((s): s is PromiseFulfilledResult<NewsItem[]> => s.status === "fulfilled");
  if (ok.length === 0) throw new Error("news: all feeds failed");
  const items = dedupeNews(ok.flatMap((s) => s.value));
  if (items.length === 0) throw new Error("news: no relevant items");
  return items;
}

/** Gesamter Pool (alle Sportarten, beide Sprachen), 5 min gecacht. */
export function getNews(): Promise<Sourced<NewsItem[]> | null> {
  return cachedSource(["news-v26"], REVALIDATE.news, loadNews);
}
