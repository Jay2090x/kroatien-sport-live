/**
 * Namens-Mehrdeutigkeit. Familiennamen wie Budimir, Soldić oder Stanišić tragen auch andere Personen
 * (Brücken-Sanierung "Budimir: …", FuPa-Nachwuchskicker "Soldic (16)", TV-Moderatorin "Lana Stanišić").
 * Statt jeden Fall einzeln zu sperren, zählt ein solcher Name nur, wenn
 *   1. der bekannte Vorname daneben steht ("Ante Budimir", "Budimir, Ante"), oder
 *   2. im Titel ein starker Sportbezug steht (Fußball bzw. bei Soldić Kampfsport) und kein fremder Vorname davor, oder
 *   3. mehrere schwache Hinweise (Wechsel, Vertrag, verletzt …) zusammenkommen und kein fremder Vorname davor steht.
 * Zählt der Name nicht, wird er aus dem Titel entfernt – danach muss die Meldung auch ohne ihn einen
 * Kroatien-/Sportbezug haben.
 */
import { fold } from "./text";

export type SportKind = "football" | "combat";

interface Ambiguous {
  id: string;
  /** Familienname (mit Fallendungen), gefaltet geprüft */
  surname: RegExp;
  /** Vorname der beobachteten Person */
  first: string;
  kind: SportKind;
  /**
   * strict: ohne Vorname/Sportkontext zählt der Name nicht (Name ist selbst Vorname/Ortsname oder bereits als Verwechslung
   * aufgefallen). Sonst (lenient) zählt er, solange kein fremder Vorname davorsteht und kein Nicht-Sport-Kontext erkennbar ist.
   */
  strict: boolean;
}

const L = String.raw`(?<![\p{L}\p{N}])`;
const surname = (s: string) => new RegExp(`${L}${s}\\p{L}*`, "giu");

export const AMBIGUOUS: Ambiguous[] = [
  { id: "budimir", surname: surname("budimir"), first: "ante", kind: "football", strict: true },
  { id: "soldic", surname: surname("soldi[cć]"), first: "roberto", kind: "combat", strict: true },
  { id: "stanisic", surname: surname("stani[sš]i[cć]"), first: "josip", kind: "football", strict: true },
  { id: "kovacic", surname: surname("kova[cč]i[cć]"), first: "mateo", kind: "football", strict: false },
  { id: "perisic", surname: surname("peri[sš]i[cć]"), first: "ivan", kind: "football", strict: false },
  { id: "pasalic", surname: surname("pa[sš]ali[cć]"), first: "mario", kind: "football", strict: false },
  { id: "sucic", surname: surname("su[cč]i[cć]"), first: "petar", kind: "football", strict: false },
  { id: "baturina", surname: surname("baturina"), first: "martin", kind: "football", strict: false },
];

/** Starker Fußballbezug: Spielgeschehen, Wettbewerbe, Vereine, Rollen */
const FOOTBALL_STRONG = new RegExp(
  [
    String.raw`\btor(?:e|es|jäger|schütze)?\b`, "treffer", "trifft", String.raw`st(?:ü|ue)rmer`, "mittelfeld", "verteidiger", "torwart", "abwehr",
    String.raw`\bgol\p{L}*`, "napada[cč]", "veznja[cč]", "braniti?telj", "golman", "elfmeter", "penal", "assist", "vorlage",
    String.raw`\bspiel(?:e|en|tag|er)?\b`, "spieltag", "partie", "utakmic", "\\bkolo\\b", "\\bmatch\\b", "anpfiff", "abpfiff", "halbzeit",
    String.raw`\d\s*[:–]\s*\d`, String.raw`\bsieg\b`, "niederlage", "remis", "unentschieden", "pobjed", "poraz", "remi\\b",
    "trainer", "trener", "coach", "kapit(?:ä|a)n", "startelf", "startformation", "ersatzbank", "\\bbank\\b",
    "fu(?:ß|ss)ball", "nogomet", "\\bliga\\b", "bundesliga", "la ?liga", "premier league", "serie a\\b", "ligue 1", "\\bhnl\\b", "eredivisie",
    "champions league", "europa league", "conference league", "nations league", "liga prvaka", "pokal", "\\bcup\\b", "\\bkup\\b", "qualifikation", "kvalifikacij", "\\bem\\b", "\\bwm\\b", "euro 20",
    "vatren", "nationalmannschaft", "nationalteam", "reprezentacij", "kroatien[- ]?(?:star|kapit|profi|kicker)",
    "osasuna", "\\bmilan\\b", "manchester|\\bcity\\b|united", "chelsea", "liverpool", "arsenal", "tottenham", "brentford", "barcelona", "real madrid", "atl[eé]tico", "bayern", "leverkusen", "dortmund",
    "leipzig", "frankfurt", "stuttgart", "hoffenheim", "juventus", "inter\\b", "napoli", "\\broma\\b", "lazio", "psv", "ajax", "benfica", "porto", "celtic", "rangers",
    "dinamo", "hajduk", "rijeka", "osijek", "istra", "vara[zž]din", "gorica", "lokomotiv", "slaven", "rude[sš]",
    "\\bfeld\\b", "spielfeld", "rasen", "\\bplatz\\b", "kabine", "spielmacher", "mitspieler", "teamkollege", "mannschaftskollege", "schiedsrichter", "auswechs", "einwechs", "ausgewechselt", "eingewechselt",
    "pressing", "zweikampf", "\\bfoul", "gelbe karte", "rote karte", "stammelf", "stammspieler", "aufgebot", "nominiert", "schachzug", "genesen", "mittelfeldspieler", "linksverteidiger", "rechtsverteidiger", "innenverteidiger",
    "momčad", "igra[cč]", "terenu", "travnjak", "sudac", "suđenj",
    "verein", "klub\\b", "\\bclub\\b", "kicker", "\\bfc\\b|\\bnk\\b|\\bhnk\\b|\\bsc\\b",
  ].join("|"),
  "iu"
);
/** Kampfsport-Bezug (Soldić): UFC/MMA/Boxen */
const COMBAT_STRONG =
  /\bufc\b|\bmma\b|\bksw\b|\bone\s+(?:fc|championship)\b|oktagon|octagon|\bk\.?\s?o\.?\b|knock-?out|nokaut|kampf|k[äa]mpf|fight|borb|borac|borilač|borilac|weltergewicht|mittelgewicht|welterweight|middleweight|cage|kavez|k[äa]fig|rematch|bout\b|\bpfc\b|\bfnc\b/iu;
/** Schwache Hinweise: passen auch zu Berufswechseln/Verträgen anderer Personen */
const WEAK = /wechsel|transfer|vertrag|verl[äa]ngert|verletz|ozljed|prelaz|potpis|ugovor|operation|comeback|rückkehr|zukunft|sommer\s+20\d\d/giu;

/** Nicht-Sport-Kontext: macht den Namen bei "lenient" Namen zu einer anderen Person */
const NON_SPORT =
  /politik|b[üu]rgermeister|gemeinde|minister|abgeordnete|partei|wahl(?:en|kampf)?|restaurant|ristorante|hochzeit|schauspiel|s[äa]nger|moderator|sendung|film|serie|album|konzert|gericht|polizei|unfall|festnahm|verhaftet|prozess|brücke|bruecke|sanierung|bau(?:projekt|stelle)|firma|unternehm|gesch[äa]ftsf[üu]hr|professor|universit[äa]t|stadtrat|župan|gradona[cč]elnik|stranka|izbor|restoran|vjenčanj|glumac|pjeva[cč]|emisij|policij|nesre[cć]|uhićen|sudnica/iu;

/** Häufige Vornamen: steht einer davor und ist es nicht der bekannte, ist eine andere Person gemeint ("Lana Stanišić") */
const OTHER_FIRST_NAMES = new Set(
  (
    "lana ana marija maja ivana ivona petra marina nina sara lea mia eva iva jelena katarina tea tina maria anna julia laura lisa sandra sabine " +
    "marko ivan josip stjepan tomislav tomas tomaš hrvoje goran zoran mladen darko dario damir zvonimir zvonko branko ante luka mateo marin " +
    "nikola nikolina petar pavao pavle matija matej mihael miro miroslav mirko dragan dejan igor ivica ivo jure jakov juraj kresimir kristijan " +
    "marijan mario mislav stipe tihomir toni vedran vlado zlatko hans peter michael thomas stefan andreas martin markus"
  ).split(" ")
);

const CAP_WORD_BEFORE = /(\p{Lu}[\p{L}'-]+)\s+$/u;
const CAP_WORD_AFTER = /^,?\s+(\p{Lu}[\p{L}'-]+)/u;

/**
 * Titel ohne Namen, die nicht den beobachteten Sportler meinen. `sportHint` bedeutet: Die Quelle ist sicher
 * eine Fußball-Rubrik (z. B. HRT "hrvatski-nogomet") – das zählt als Fußballbezug, nie als Kampfsportbezug.
 */
export function withoutAmbiguousNames(title: string, opts: { sportHint?: SportKind } = {}): string {
  let out = title;
  for (const a of AMBIGUOUS) {
    a.surname.lastIndex = 0;
    if (!a.surname.test(out)) continue;
    const strong = a.kind === "football" ? FOOTBALL_STRONG : COMBAT_STRONG;
    // Kontext ohne die Namen selbst prüfen ("Soldic" enthält z. B. kein Kampfwort, "Sučić" kein Fußballwort)
    const rest = out.replace(a.surname, " ");
    const hasStrong = strong.test(rest) || opts.sportHint === a.kind;
    const weakCount = (rest.match(WEAK) ?? []).length;
    out = out.replace(a.surname, (m: string, offset: number, whole: string) => {
      const before = whole.slice(0, offset);
      const after = whole.slice(offset + m.length);
      const first = fold(before.match(CAP_WORD_BEFORE)?.[1] ?? "");
      const firstAfter = fold(after.match(CAP_WORD_AFTER)?.[1] ?? "");
      // 1. bekannter Vorname → immer zählt der Name ("Ante Budimir", "Budimir, Ante")
      if (first === a.first || firstAfter === a.first) return m;
      // fremder Vorname davor ("Lana Stanišić") → andere Person
      if (first && first !== a.first && OTHER_FIRST_NAMES.has(first)) return " ";
      // 2./3. Kontext
      if (hasStrong || weakCount >= 2) return m;
      // "lenient": zählt, solange nichts auf eine andere Person hindeutet
      if (!a.strict && !NON_SPORT.test(rest)) return m;
      return " ";
    });
  }
  return out;
}

/** Namens-Mehrdeutigkeit: wurde mindestens ein Name entfernt? */
export function dropsAmbiguousName(title: string, opts: { sportHint?: SportKind } = {}): boolean {
  return withoutAmbiguousNames(title, opts) !== title;
}
