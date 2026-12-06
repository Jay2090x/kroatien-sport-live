/**
 * Textwerkzeuge für den News-Filter (rein, ohne Netzwerk): Normalisierung, Token- und Trigramm-Ähnlichkeit.
 */

/** Kleinbuchstaben ohne Diakritika (č→c, ß→ss, đ→d) */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");
}

/** Füllwörter (DE + HR), die für den Vergleich von Titeln nichts beitragen */
const STOP = new Set(
  (
    "der die das den dem des ein eine einen einem und oder mit von vom zum zur fur bei nach vor als auf aus ist sind wird war im in an am " +
    "nicht auch noch nun wie was wer wen sich dass sein ihre ihr ihm uber unter gegen beim durch sehr mehr " +
    "je su da se na za od do iz sa kao ali ili nije bio bila bilo ce jos vec koji koja koje cije sto"
  ).split(" ")
);

/** Angehängte Quelle ("… - Kicker", "… | Sky Sport") entfernen */
export function stripSourceSuffix(title: string, source?: string | null): string {
  let t = title.trim();
  if (source) {
    for (const sep of [" - ", " – ", " | "]) {
      if (t.endsWith(sep + source)) t = t.slice(0, -(sep.length + source.length)).trim();
    }
  }
  return t;
}

/**
 * Normalisierter Titel: gefaltet, Ergebnisse vereinheitlicht ("2:0", "2-0" → "2 0"), Satzzeichen weg,
 * Mehrfach-Leerzeichen zusammengezogen.
 */
export function normalizeTitle(s: string): string {
  return fold(s)
    .replace(/(\d)\s*[:–-]\s*(\d)/g, "$1 $2")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Inhaltswörter (≥ 3 Zeichen, ohne Füllwörter) */
export function tokenSet(s: string): Set<string> {
  const out = new Set<string>();
  for (const t of normalizeTitle(s).split(" ")) if (t.length > 2 && !STOP.has(t)) out.add(t);
  return out;
}

/** Zeichen-Trigramme des normalisierten Titels (mit Wortgrenzen-Polster) */
export function trigramSet(s: string): Set<string> {
  const n = ` ${normalizeTitle(s)} `;
  const out = new Set<string>();
  for (let i = 0; i + 3 <= n.length; i++) out.add(n.slice(i, i + 3));
  return out;
}

export function jaccard<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}
export function dice<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return (2 * inter) / (a.size + b.size);
}
/** Anteil des kleineren Satzes, der im größeren steckt (erkennt Kürzungen: "Titel" vs "Titel – Zusatz …") */
export function containment<T>(a: Set<T>, b: Set<T>): number {
  const [s, l] = a.size <= b.size ? [a, b] : [b, a];
  if (s.size === 0) return 0;
  let inter = 0;
  for (const t of s) if (l.has(t)) inter++;
  return inter / s.size;
}

/** Ergebnis "2:0", "0:2" bzw. "0-2" → "0-2" (Reihenfolge egal: Heim/Gast-Sicht der Medien unterscheidet sich) */
export function scoreOf(title: string): string | null {
  const m = title.match(/(?<![\d:]|\d[–-])(\d{1,2})\s*[:–-]\s*(\d{1,2})(?!\d|[:–-]\d)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])].sort((a, b) => a - b).join("-");
}

export interface TitleSig {
  tok: Set<string>;
  tri: Set<string>;
  score: string | null;
}
export function titleSig(title: string): TitleSig {
  return { tok: tokenSet(title), tri: trigramSet(title), score: scoreOf(title) };
}

/**
 * Nahezu gleicher Titel (dieselbe Meldung mehrfach, ggf. leicht umformuliert):
 * Wort-Jaccard ≥ 0,5, Trigramm-Dice ≥ 0,62 oder eine Kürzung (≥ 4 Wörter vollständig enthalten).
 * Zwei verschiedene Spielstände (1:0 / 2:2) schließen Gleichheit aus – das sind verschiedene Spiele.
 */
export function nearDuplicate(a: TitleSig, b: TitleSig): boolean {
  if (a.tok.size === 0 || b.tok.size === 0) return false;
  if (a.score && b.score && a.score !== b.score) return false;
  if (jaccard(a.tok, b.tok) >= 0.5) return true;
  if (dice(a.tri, b.tri) >= 0.62) return true;
  const small = Math.min(a.tok.size, b.tok.size);
  return small >= 4 && containment(a.tok, b.tok) >= 0.85;
}
