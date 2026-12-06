/**
 * Einfacher Spam-/Clickbait-Score (rein regelbasiert, kostenlos). Jedes Signal gibt Punkte, ab
 * SPAM_THRESHOLD wird die Schlagzeile verworfen. Einzelne Signale (ein Ausrufezeichen, "Sensation")
 * genügen nie – kroatische Sportschlagzeilen enden oft mit "!".
 */

export const SPAM_THRESHOLD = 3;

/** harte Treffer: Sonderzeichen-Müll, Stream-Köder, fremde Schriften (13.11., 19.10., 12.10.2026) */
const HARD_SPAM =
  /\[\[|\]\]|==|'''|\+~|[\^~@$][\^~@$+!\[\]]{2,}|[\^~@$+!\[\]]{2,}[\^~@$]|\[[^\]]*!\]|u[zž]ivo prijenos gledati|gledati online|live ?stream|stream kostenlos|free live|\bfudbal\b.*\bu[zž]ivo\b|\bu[zž]ivo\b.*\bfudbal\b|[!$>][!$>]+\[|\[live!|ansehen\]|\p{Script=Cyrillic}|\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/iu;

const CLICKBAIT_DE =
  /nicht glauben|unglaublich|das musst du|dieses video|was dann passiert|was jetzt passiert|so reagiert|krass|wahnsinn|hammer|bombe|skandal|schockierend|enth(?:ü|ue)llt|die wahrheit|keiner hat damit|geheim|heimlich|jetzt ansehen|hier ansehen|klick|gratis|kostenlos/iu;
const CLICKBAIT_HR =
  /ne[cć]ete vjerovati|[sš]okantn|evo [sš]to|pogledajte|jeste li vidjeli|nevjerojatn|neviđen|ludnica|bomba|razotkriv|istina o|tajn|besplatn/iu;
/** Kein Spam, aber Hinweis auf Datenseite/Werbung */
const BETTING = /wettquote|wetten|quoten|kladionic|kvote|\btipp\b|prognose|betting|\bodds\b/iu;
const LISTICLE = /^(?:top\s*)?\d{1,2}\s+(?:dinge|gr[uü]nde|spieler|fakten|momente|tore|stvari|razloga)\b|\b\d{1,2}\s+(?:dinge|gr[uü]nde|fakten),? die\b/iu;

export interface SpamResult {
  score: number;
  signals: string[];
}

export function spamScore(title: string, source = ""): SpamResult {
  const signals: string[] = [];
  let score = 0;
  const add = (pts: number, why: string) => {
    score += pts;
    signals.push(why);
  };
  if (HARD_SPAM.test(title) || HARD_SPAM.test(source)) add(5, "stream/special-char bait");
  if (/[!?]{2,}/.test(title)) add(2, "repeated !/?");
  // Wörter in GROSSBUCHSTABEN (≥ 4 Buchstaben, ohne Abkürzungen wie UEFA/NBA/HNL/EURO)
  const letters = title.replace(/[^\p{L}]/gu, "");
  const upperRatio = letters.length >= 12 ? (title.match(/\p{Lu}/gu) ?? []).length / letters.length : 0;
  if (upperRatio > 0.8) add(3, "all caps");
  else {
    const shouted = (title.match(/(?<![\p{L}\d])\p{Lu}{5,}(?![\p{L}\d])/gu) ?? []).filter((w) => !/^(?:UEFA|EURO|EUROPA|HNL|HRT|SUPERSPORT|FIFA|EHF|NBA|BILD|KICKER)$/.test(w));
    if (shouted.length >= 3) add(3, "shouting");
    else if (shouted.length === 2) add(2, "shouting");
  }
  const bait = (title.match(CLICKBAIT_DE) ?? []).length + (title.match(CLICKBAIT_HR) ?? []).length;
  if (bait >= 2) add(3, "clickbait phrases");
  else if (bait === 1) add(1, "clickbait phrase");
  const emoji = (title.match(/\p{Extended_Pictographic}/gu) ?? []).length;
  if (emoji >= 4) add(2, "emoji flood");
  else if (emoji >= 2) add(1, "emoji");
  if ((title.match(/#\p{L}+/gu) ?? []).length >= 2) add(2, "hashtags");
  if (LISTICLE.test(title)) add(2, "listicle");
  if (BETTING.test(title)) add(2, "betting");
  if (/(?:…|\.\.\.)\s*$/.test(title)) add(1, "cut-off teaser");
  const odd = (title.replace(/\p{Extended_Pictographic}/gu, "").match(/[^\p{L}\p{N}\s.,:;!?'"„“”()\-–—/&%+|…’‘°]/gu) ?? []).length;
  if (odd / Math.max(10, title.length) > 0.12) add(2, "symbol noise");
  if (title.trim().length < 12) add(1, "very short");
  return { score, signals };
}

export function isSpam(title: string, source = ""): boolean {
  return spamScore(title, source).score >= SPAM_THRESHOLD;
}
