/**
 * Sprachprüfung: DE- und HR-Feed enthalten nur Titel in der jeweiligen Sprache.
 *
 * `detectLang` (DE | HR | EN) kennt nur drei Sprachen. Google News liefert aber auch italienische, spanische,
 * französische, portugiesische, niederländische, türkische, indonesische … Titel (und maschinell Übersetztes).
 * `foreignScore` zählt eindeutige Funktionswörter dieser Sprachen; Wörter, die auch in DE/HR-Titeln vorkommen
 * können ("per Elfmeter", "una"), zählen nur, wenn die Sprache sonst unbestimmt ist.
 */
import { detectLang, type TextLang } from "../lang-detect";

const B = String.raw`(?<![\p{L}\p{N}_])`;
const E = String.raw`(?![\p{L}\p{N}_])`;
const words = (alt: string) => new RegExp(`${B}(?:${alt})${E}`, "giu");

/** Eindeutig fremde Funktionswörter (kommen in deutschen/kroatischen Titeln praktisch nie vor) */
const STRONG_FOREIGN = words(
  [
    // Indonesisch/Malaiisch
    "yang|lewat|dengan|untuk|tidak|samakan|skor|cetak|menang|kalah|oleh|akan|sudah|dari|ini|itu|pada|adalah",
    // Spanisch/Portugiesisch
    "los|las|del|que|con|por|porque|más|pero|este|esta|sus|cuando|partido|goles|não|uma|você|jogo|também|já|nós|são|dos",
    // Italienisch
    "il|della|delle|dello|che|nel|gli|sono|questo|questa|perch[eé]|siamo|ancora|anche|ecco|quando|abbiamo|voluto|guardare|cosa|succede|rigorista|dopo|contro|squadra|partita|stagione",
    // Französisch
    "une|les|avec|pour|dans|aux|sont|mais|cette|ses|était|après|contre|victoire",
    // Niederländisch
    "het|een|van de|voor|naar|werd|zijn|ook|bij de|over de|maar|wedstrijd",
    // Türkisch/Polnisch/Tschechisch/Ungarisch/Rumänisch (häufige, eindeutige Wörter)
    "ve|bir|için|ile|maçı|galibiyet|jest|się|przez|zawodnik|mecz|když|jeho|byl|zápas|és|egy|hogy|mérkőzés|și|sau|pentru|este|meci",
  ].join("|")
);
/** Wörter, die auch in deutschen/kroatischen Titeln vorkommen können – zählen nur ohne erkannte Sprache */
const WEAK_FOREIGN = words("el|il|per|una|che|sul|os|de|la|le|du|au|en|di|da|do|al|lo");

/** Eigennamen mit fremden Funktionswörtern ("Los Angeles Clippers", "Del Piero") zählen nicht */
const FOREIGN_NAMES = /los angeles|del piero|el shaarawy|la liga|real sociedad|de bruyne|van de beek|van dijk|de ligt|de jong|di maria|el clásico|el clasico/giu;

export function foreignScore(raw: string): { strong: number; weak: number } {
  const title = raw.replace(FOREIGN_NAMES, " ");
  STRONG_FOREIGN.lastIndex = 0;
  WEAK_FOREIGN.lastIndex = 0;
  return {
    strong: (title.match(STRONG_FOREIGN) ?? []).length,
    weak: (title.match(WEAK_FOREIGN) ?? []).length,
  };
}

export type LangVerdict = { ok: true; lang: "de" | "hr" } | { ok: false; reason: "english" | "foreign" | "wrong-script" };

/**
 * @param feedLang erwartete Sprache der Quelle (Google-Feed hl=de bzw. hl=hr)
 */
export function checkLanguage(title: string, feedLang: "de" | "hr"): LangVerdict {
  // fremde Schriften (kyrillisch, chinesisch, japanisch, koreanisch, arabisch, griechisch, thailändisch, hebräisch)
  if (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|\p{Script=Arabic}|\p{Script=Greek}|\p{Script=Thai}|\p{Script=Hebrew}|\p{Script=Cyrillic}/u.test(title))
    return { ok: false, reason: "wrong-script" };
  const det: TextLang | null = detectLang(title);
  if (det === "en") return { ok: false, reason: "english" };
  const f = foreignScore(title);
  // mehrere eindeutig fremde Funktionswörter überstimmen eine schwache DE/HR-Erkennung (z. B. nur durch Namen)
  if (f.strong >= 2) return { ok: false, reason: "foreign" };
  if (det === null && (f.strong >= 1 || f.weak >= 2)) return { ok: false, reason: "foreign" };
  return { ok: true, lang: det ?? feedLang };
}

/** Englische Titel aussortieren (Anzeige nur DE/HR): mindestens 2 typisch englische Wörter. */
const EN_WORDS = /\b(the|and|of|his|her|with|for|following|after|from|will|is|at|to|open|talks|next|fight|wins?|says)\b/gi;
export function looksEnglish(title: string): boolean {
  return (title.match(EN_WORDS) ?? []).length >= 2 && !/[čćžšđäöüß]/i.test(title);
}
