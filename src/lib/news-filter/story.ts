/**
 * Geschichten erkennen: dieselbe Meldung aus mehreren Medien, dieselbe Partie, derselbe Spieler im selben
 * Zeitfenster – und Wiederholungen alter Geschichten mit neuem Datum.
 *
 * Drei Stufen:
 *  1. nearDuplicate (text.ts): nahezu gleicher Titel (Wort-Jaccard / Trigramm-Dice / Kürzung), gleiche Sprache.
 *     → `dedupeNews` behält die beste Quelle (HRT/Qualitätsmedium vor Aggregator, dann die jüngste).
 *  2. sameEvent: gleiche Partie (kroatischer Verein + gleiches Ergebnis oder gleicher Gegner), gleicher Spieler +
 *     gemeinsamer Eigenname, oder ≥ 3 gemeinsame Eigennamen – jeweils innerhalb von 48 h. → `diversifyNews`.
 *  3. isRehash: später veröffentlichte, inhaltlich fast gleiche Meldung zu einer ≥ 20 h älteren → keine neue Meldung
 *     (Google indexiert alte Seiten mit frischem Datum neu; Medien wärmen dieselbe Geschichte tagelang auf).
 */
import { fold, nearDuplicate, scoreOf, titleSig, type TitleSig, dice, jaccard } from "./text";

export const H = 3600_000;
/** Zeitfenster, in dem zwei Meldungen mit gleichen Eigennamen als dieselbe Geschichte gelten */
export const EVENT_WINDOW_MS = 48 * H;
/** Ab diesem Abstand zur ersten Meldung der Geschichte ist eine neue Fassung eine Wiederholung */
export const REHASH_AFTER_MS = 20 * H;

export interface StoryItem {
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  lang: string;
  /** Zeitpunkt der ersten Meldung dieser Geschichte (Zusammenfassung ähnlicher Titel); fehlt = publishedAt */
  firstSeen?: string;
}

/** Spielernamen (gefaltet) für Themen-Vielfalt und gleichen Spieler */
export const PLAYERS = [
  "modric", "gvardiol", "kovacic", "kramaric", "perisic", "livakovic", "baturina", "budimir", "sucic",
  "stanisic", "pasalic", "brozovic", "majer", "vlasic", "sosa", "soldic", "hrgovic", "plantic", "smakici",
  "zubac", "hezonja", "cilic", "dalic",
];
/** großgeschriebene Wörter, die kein Ereignis kennzeichnen */
const GENERIC_CAPS = new Set(
  "der die das ein eine und mit nach fur bei vor gegen news heute fussball bundesliga liga spieltag zahlen tor tore sieg spiel trainer".split(" ")
);
/** Vereinsnamen vereinheitlichen (Bayer = Leverkusen, live 28.11.2026: dreimal dieselbe Partie Dinamo–Leverkusen 0:2) */
const CAP_ALIAS: Record<string, string> = { bayer: "leverkusen", bayer04: "leverkusen", b04: "leverkusen", werkself: "leverkusen", gnk: "", hnk: "" };
/** Stadtnamen, die nur Teil des Vereinsnamens sind ("Dinamo Zagreb", "Hajduk Split") */
const CLUB_CITY: Record<string, string> = { dinamo: "zagreb", hajduk: "split" };
export const CRO_CLUBS = new Set(["dinamo", "hajduk", "rijeka", "osijek", "istra", "varazdin", "gorica", "lokomotiva", "slaven", "rudes"]);
/** Wettbewerbs-/Länderwörter – kein Hinweis auf denselben Gegner */
const NOT_OPPONENT = new Set("hnl supersport uefa europa league conference champions liga prva kroatien hrvatska kroatische ranking".split(" "));

export function playersOf(title: string): string[] {
  const t = fold(title);
  return PLAYERS.filter((p) => t.includes(p));
}
/** Eigennamen-artige Tokens (großgeschrieben, ≥ 3 Zeichen, auch Abkürzungen wie TSG) */
export function capsOf(title: string): Set<string> {
  const out = new Set<string>();
  for (const w of title.match(/\p{Lu}[\p{L}\d]{2,}/gu) ?? []) {
    let f = fold(w).replace(/s$/, "");
    if (f in CAP_ALIAS) f = CAP_ALIAS[f];
    if (f && !GENERIC_CAPS.has(f)) out.add(f);
  }
  for (const [club, city] of Object.entries(CLUB_CITY)) if (out.has(club)) out.delete(city);
  return out;
}

export interface EventSig {
  players: string[];
  caps: Set<string>;
  scores: Set<string>;
  t: number;
}
export function eventSig(item: StoryItem): EventSig {
  const players = playersOf(item.title);
  const caps = capsOf(item.title);
  for (const p of players) caps.delete(p);
  const s = scoreOf(item.title);
  return { players, caps, scores: new Set(s ? [s] : []), t: Date.parse(item.publishedAt) };
}

/** Gleiche Partie bzw. Geschichte? (symmetrisch genug für Gruppierung; `a` ist die bereits behaltene Geschichte) */
export function sameEvent(a: EventSig, b: EventSig): boolean {
  if (Math.abs(a.t - b.t) > EVENT_WINDOW_MS) return false;
  let shared = 0;
  let sharedClub = false;
  let sharedOther = 0;
  for (const c of b.caps)
    if (a.caps.has(c)) {
      shared++;
      if (CRO_CLUBS.has(c)) sharedClub = true;
      else if (!NOT_OPPONENT.has(c)) sharedOther++;
    }
  const samePlayer = b.players.some((p) => a.players.includes(p));
  const bScore = [...b.scores][0];
  const sameMatch = sharedClub && ((bScore != null && a.scores.has(bScore)) || sharedOther >= 1);
  return (samePlayer && shared >= 1) || shared >= 3 || sameMatch;
}

/* ---------- Quellenrang: welche Fassung bleibt? ---------- */

const TIER_TOP = /hrt|sportschau|kicker|orf|der standard|derstandard|apa|dpa|reuters|faz|spiegel|s[üu]ddeutsche|zeit\.de|nzz|index\.hr|jutarnji|ve[cč]ernji|sportske novosti|sportnet|24sata|tportal|net\.hr|dnevnik\.hr|slobodna dalmacija|hnl\.hr|hns|uefa|ehf|fifa|sky sport/i;
const TIER_LOW = /tu futbolero|tribuna|onefootball|yahoo|msn|newsbreak|dailyhunt|google news|aggregat|footballtransfers|sportskeeda/i;
export function sourceTier(source: string): number {
  if (source === "HRT Sport") return 3;
  if (TIER_TOP.test(source)) return 2;
  if (TIER_LOW.test(source)) return 0;
  return 1;
}
/** besser = höherer Quellenrang, bei Gleichstand die jüngere Meldung */
export function betterSource(a: StoryItem, b: StoryItem): number {
  return sourceTier(b.source) - sourceTier(a.source) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
}

/**
 * Pool-Dedupe: gleiche URL oder nahezu gleicher Titel (gleiche Sprache) → nur die beste Quelle bleibt.
 * Der Rest der Geschichte wird als `firstSeen` (früheste Meldung) vermerkt, damit spätere Wiederholungen
 * erkannt werden und keine neue Aktualität bekommen.
 */
export function dedupeStories<T extends StoryItem>(all: T[]): T[] {
  const sorted = [...all].sort(betterSource);
  const kept: Array<{ item: T; sig: TitleSig; first: number }> = [];
  for (const item of sorted) {
    const sig = titleSig(item.title);
    if (sig.tok.size === 0) continue;
    const t = Date.parse(item.publishedAt);
    const dup = kept.find((k) => k.item.url === item.url || (k.item.lang === item.lang && nearDuplicate(k.sig, sig)));
    if (dup) {
      dup.first = Math.min(dup.first, t, Date.parse(item.firstSeen ?? item.publishedAt));
      continue;
    }
    kept.push({ item, sig, first: Math.min(t, Date.parse(item.firstSeen ?? item.publishedAt)) });
  }
  return kept.map((k) => (k.first < Date.parse(k.item.publishedAt) ? { ...k.item, firstSeen: new Date(k.first).toISOString() } : k.item));
}

/**
 * Wiederholung? `later` ist ≥ REHASH_AFTER_MS nach `earlier` erschienen und inhaltlich (fast) dasselbe:
 * Titel-Ähnlichkeit (nearDuplicate bzw. Trigramm-Dice ≥ 0,7) oder gleiche Partie mit gleichem Ergebnis.
 * (Reine Themen-Nähe wie "Handball-EM Kroatien" genügt nicht – das wären Folgemeldungen mit neuen Fakten.)
 * Neue Fakten (anderes Ergebnis) machen es zu einer neuen Meldung.
 */
export function isRehash(earlier: StoryItem, later: StoryItem): boolean {
  if (earlier.lang !== later.lang) return false;
  const gap = Date.parse(later.publishedAt) - Date.parse(earlier.firstSeen ?? earlier.publishedAt);
  if (gap < REHASH_AFTER_MS) return false;
  const a = titleSig(earlier.title);
  const b = titleSig(later.title);
  if (a.score && b.score && a.score !== b.score) return false;
  if (nearDuplicate(a, b) || dice(a.tri, b.tri) >= 0.7 || jaccard(a.tok, b.tok) >= 0.5) return true;
  const ea = eventSig(earlier);
  const eb = eventSig(later);
  const sameScore = a.score != null && a.score === b.score;
  return sameScore && [...eb.caps].some((c) => ea.caps.has(c) && CRO_CLUBS.has(c));
}

/**
 * Wiederholungen aus der Liste nehmen: Eine Meldung, die nahezu dieselbe wie eine ≥ 20 h ältere ist (oder deren
 * `firstSeen` ≥ 20 h vor ihr liegt), kommt nicht noch einmal. Alte Geschichten bekommen so kein neues Datum.
 */
export function dropRehashes<T extends StoryItem>(items: T[]): T[] {
  const byTime = [...items].sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
  const drop = new Set<T>();
  for (let i = 0; i < byTime.length; i++) {
    const later = byTime[i];
    if (later.firstSeen && Date.parse(later.publishedAt) - Date.parse(later.firstSeen) >= REHASH_AFTER_MS) {
      drop.add(later);
      continue;
    }
    for (let j = 0; j < i; j++) {
      if (isRehash(byTime[j], later)) {
        drop.add(later);
        break;
      }
    }
  }
  return items.filter((n) => !drop.has(n));
}

/**
 * Gleiche Geschichte aus mehreren Medien zusammenfassen und Themen streuen (höchstens `perPlayer` pro Spieler).
 * Erwartet eine nach Wichtigkeit sortierte Liste; die erste Meldung je Geschichte bleibt.
 */
export function diversifyStories<T extends StoryItem>(ranked: T[], perPlayer = 2): T[] {
  const kept: Array<{ n: T; sig: EventSig; tsig: TitleSig }> = [];
  const perP = new Map<string, number>();
  for (const n of ranked) {
    const sig = eventSig(n);
    const tsig = titleSig(n.title);
    const dup = kept.find((k) => sameEvent(k.sig, sig) || (Math.abs(k.sig.t - sig.t) <= EVENT_WINDOW_MS && nearDuplicate(k.tsig, tsig)));
    if (dup) {
      // Geschichte merkt sich Namen/Ergebnis aller Meldungen (z. B. "Bayer" aus der einen, "2:0" aus der anderen)
      for (const c of sig.caps) dup.sig.caps.add(c);
      for (const s of sig.scores) dup.sig.scores.add(s);
      continue;
    }
    if (sig.players.some((p) => (perP.get(p) ?? 0) >= perPlayer)) continue;
    for (const p of sig.players) perP.set(p, (perP.get(p) ?? 0) + 1);
    kept.push({ n, sig, tsig });
  }
  return kept.map((k) => k.n);
}
