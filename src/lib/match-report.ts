/**
 * Automatische Kurzberichte (2–4 Sätze) aus echten Spieldaten – Regeln und Textbausteine, keine KI, keine Kosten.
 *
 * Grundsätze
 *  - Nur Fakten aus den Daten: Ergebnis, Halbzeitstand, Torschützen mit Minute, Karten, Elfmeter, Kroaten im Einsatz,
 *    Tabellenwirkung (Platz/Punkte vorher und nachher). Keine Wertungen ("stark", "verdient" …).
 *  - Fehlt eine Angabe oder passt sie nicht zum Endstand (z. B. Torliste unvollständig), entfällt der Satz – es wird nie geraten.
 *  - DE und HR sind getrennte Textsätze. Die Wortwahl variiert, ist aber pro Spiel-ID immer gleich (kein Zufall).
 *  - HR: Vereins-/Ländernamen kommen nur im Nominativ vor (so wie sie in den Daten stehen) – die Sätze sind so gebaut,
 *    dass kein Kasus eines Namens nötig ist. Zahlwörter (gol/gola, bod/boda/bodova …) werden regelkonform gebeugt.
 *
 * Diese Datei hat bewusst keine Laufzeit-Importe, damit sie sowohl in Next.js als auch im Node-Test läuft.
 */

export type ReportLang = "de" | "hr";
export type ReportSide = "home" | "away";

export interface ReportEvent {
  kind: "goal" | "penalty" | "owngoal" | "yellow" | "red" | "pen-miss";
  /** wie angezeigt: "24'", "45+2'" */
  minute: string;
  /** Tore (auch Eigentore): die Mannschaft, der das Tor gutgeschrieben wird; Karten/Elfmeter: Team des Spielers */
  side: ReportSide | null;
  name: string | null;
}

export interface ReportCroat {
  name: string;
  side: ReportSide;
  role: "start" | "sub";
  /** Starter, der später ausgewechselt wurde */
  subbedOff?: boolean;
}

export interface TableLine {
  points: number;
  pointsBefore: number;
  /** null = Platz nicht eindeutig (Punktgleichheit, Reihung hängt von Tiebreaks ab) */
  rank: number | null;
  rankBefore: number | null;
}

export interface ReportInput {
  /** Spiel-ID (Seed für die Wortwahl) */
  id: string;
  lang: ReportLang;
  state: "pre" | "in" | "post" | "unknown";
  /** Namen bereits in der Sprache des Berichts */
  home: { name: string; score: number | null };
  away: { name: string; score: number | null };
  /** Halbzeitstand (Heim, Gast) – nur wenn aus den Daten belegt */
  halfTime?: [number, number] | null;
  /** Spiel ging in die Verlängerung */
  extraTime?: boolean;
  /** Elfmeterschießen entschieden: Ergebnis (Heim, Gast), falls bekannt */
  pens?: { score: [number, number] | null } | null;
  /** Live: Spielminute ("67'", "45+2'"), null = unbekannt */
  clock?: string | null;
  halftime?: boolean;
  /** null/undefined = die Quelle liefert keine Ereignisse (z. B. HNL) */
  events?: ReportEvent[] | null;
  /** Gelbe/Rote Karten laut Teamstatistik der Quelle (Heim, Gast) */
  cards?: { yellow: [number, number] | null; red: [number, number] | null } | null;
  /** Kroatische Spieler (nur bei Vereinsspielen, in denen es sie gibt) */
  croats?: ReportCroat[];
  /** Tabellenwirkung (nur wenn belegt) */
  table?: { league: string; home: TableLine; away: TableLine } | null;
}

/* ---------- Hilfen ---------- */

/** FNV-1a – stabiler Hash für die Wortwahl pro Spiel */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
const pick = <T>(list: readonly T[], id: string, salt: string): T => list[hash(`${id}|${salt}`) % list.length];

/** "24'" → 24; "45+2'" → 45.02; unbekannt → 999 */
export function minuteValue(m: string): number {
  const r = /^(\d+)(?:\s*'?\s*\+\s*(\d+))?/.exec(m.trim());
  return r ? Number(r[1]) + Number(r[2] ?? 0) / 100 : 999;
}
/** "67'" → "67", "45+2'" → "45+2" */
function plainMinute(m: string): string {
  const r = /^(\d+)(?:\s*'?\s*\+\s*(\d+))?/.exec(m.trim());
  return r ? (r[2] ? `${r[1]}+${r[2]}` : r[1]) : "";
}
const apos = (m: string) => {
  const p = plainMinute(m);
  return p ? `${p}'` : "";
};

/** Kroatische Mehrzahl: 1 / 2–4 / 5+ (11–14 → 5+) */
export function hrPlural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n);
  const m100 = a % 100;
  const m10 = a % 10;
  if (m100 >= 11 && m100 <= 14) return many;
  if (m10 === 1) return one;
  if (m10 >= 2 && m10 <= 4) return few;
  return many;
}

/** Länder mit Artikel im Deutschen (nach "gegen" → Akkusativ) */
const DE_ACC: Record<string, string> = {
  Niederlande: "die Niederlande",
  Schweiz: "die Schweiz",
  Slowakei: "die Slowakei",
  Türkei: "die Türkei",
  Ukraine: "die Ukraine",
  USA: "die USA",
  Färöer: "die Färöer",
  Elfenbeinküste: "die Elfenbeinküste",
  "Vereinigte Staaten": "die Vereinigten Staaten",
  "Dominikanische Republik": "die Dominikanische Republik",
  "Vereinigte Arabische Emirate": "die Vereinigten Arabischen Emirate",
  Mongolei: "die Mongolei",
};
export const deAcc = (name: string) => DE_ACC[name] ?? name;

const num = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);

/* ---------- Auswertung der Daten ---------- */

interface Tally {
  home: number;
  away: number;
  /** alle Tore haben eine Mannschaft und einen Namen */
  complete: boolean;
}
/** Tore laut Ereignisliste je Seite (Eigentore zählen für die gutgeschriebene Mannschaft). */
export function tally(events: ReportEvent[]): Tally {
  const t: Tally = { home: 0, away: 0, complete: true };
  for (const e of events) {
    if (e.kind !== "goal" && e.kind !== "penalty" && e.kind !== "owngoal") continue;
    if (e.side === "home") t.home++;
    else if (e.side === "away") t.away++;
    else t.complete = false;
    if (!e.name || e.name === "?") t.complete = false;
  }
  return t;
}

/** Die Torliste darf nur genutzt werden, wenn sie genau zum aktuellen Stand passt. */
export function goalsReliable(i: ReportInput): boolean {
  if (!i.events || !num(i.home.score) || !num(i.away.score)) return false;
  const t = tally(i.events);
  return t.complete && t.home === i.home.score && t.away === i.away.score;
}
const scoresKnown = (i: ReportInput) => num(i.home.score) && num(i.away.score);

interface Scorer {
  side: ReportSide;
  name: string;
  /** (Minute, Zusatz) */
  goals: Array<{ minute: string; kind: "goal" | "penalty" | "owngoal" }>;
}
function scorers(events: ReportEvent[]): Scorer[] {
  const sorted = events
    .filter((e) => e.kind === "goal" || e.kind === "penalty" || e.kind === "owngoal")
    .map((e, i) => ({ e, i }))
    .sort((a, b) => minuteValue(a.e.minute) - minuteValue(b.e.minute) || a.i - b.i)
    .map((x) => x.e);
  const out: Scorer[] = [];
  for (const e of sorted) {
    let s = out.find((x) => x.side === e.side && x.name === e.name);
    if (!s) {
      s = { side: e.side as ReportSide, name: e.name as string, goals: [] };
      out.push(s);
    }
    s.goals.push({ minute: apos(e.minute), kind: e.kind as "goal" | "penalty" | "owngoal" });
  }
  return out;
}

type Words = {
  pen: string;
  own: string;
};
function goalList(s: Scorer, w: Words): string {
  const parts = s.goals.map((g) => `${g.minute}${g.kind === "penalty" ? ` ${w.pen}` : g.kind === "owngoal" ? ` ${w.own}` : ""}`.trim());
  return `${s.name} (${parts.join(", ")})`;
}

const hasPens = (i: ReportInput) => !!i.pens;
const decided = (i: ReportInput): "home" | "away" | "draw" => {
  const h = i.home.score as number;
  const a = i.away.score as number;
  return h > a ? "home" : h < a ? "away" : "draw";
};

/* ---------- Deutsch ---------- */

const DE_W: Words = { pen: "Elfmeter", own: "Eigentor" };

function deResult(i: ReportInput): string {
  const H = i.home.name;
  const A = i.away.name;
  const h = i.home.score as number;
  const a = i.away.score as number;
  const s = `${h}:${a}`;
  const res = decided(i);
  const et = i.extraTime || hasPens(i) ? " nach Verlängerung" : "";
  let t: string;
  if (res === "draw") {
    if (h === 0 && !et)
      t = pick(
        [`${H} und ${A} trennten sich torlos 0:0`, `${H} – ${A} endete 0:0, es fiel kein Tor`, `Torlos blieb es zwischen ${H} und ${A} (0:0)`],
        i.id,
        "r",
      );
    else
      t = pick(
        [
          `${H} und ${A} trennten sich${et} ${s}`,
          `${H} – ${A} endete${et} mit einem ${s}-Unentschieden`,
          `Unentschieden${et}: ${H} – ${A} ${s}`,
        ],
        i.id,
        "r",
      );
  } else if (res === "home") {
    t = pick(
      [
        `${H} besiegte ${deAcc(A)}${et} mit ${s}`,
        `${H} gewann${et} gegen ${deAcc(A)} mit ${s}`,
        `Im Spiel ${H} – ${A} setzte sich ${H}${et} durch (Endstand ${s})`,
        `${H} – ${A} endete${et} ${s}: Der Sieg ging an ${H}`,
      ],
      i.id,
      "r",
    );
  } else {
    t = pick(
      [
        `${H} verlor${et} gegen ${deAcc(A)} mit ${h}:${a}`,
        `Im Spiel ${H} – ${A} setzte sich ${A}${et} durch (Endstand ${s})`,
        `${H} – ${A} endete${et} ${s}: Der Sieg ging an ${A}`,
      ],
      i.id,
      "r",
    );
  }
  if (hasPens(i)) {
    const p = i.pens!.score;
    t += p ? `; das Elfmeterschießen gewann ${p[0] > p[1] ? H : A} (${p[0]}:${p[1]})` : "; die Entscheidung fiel im Elfmeterschießen";
  }
  if (i.halfTime && !(h === 0 && a === 0)) {
    const [x, y] = i.halfTime;
    t += t.endsWith(")") ? `, Halbzeitstand ${x}:${y}` : pick([` (Halbzeit ${x}:${y})`, `, zur Pause hatte es ${x}:${y} gestanden`], i.id, "ht");
  }
  return `${t}.`;
}

function deLive(i: ReportInput): string {
  const H = i.home.name;
  const A = i.away.name;
  const h = i.home.score as number;
  const a = i.away.score as number;
  const s = `${h}:${a}`;
  const lead = h > a ? `${H} führt` : h < a ? `${A} führt` : "es steht unentschieden";
  const m = i.clock ? plainMinute(i.clock) : "";
  if (i.halftime) return `Halbzeit: ${H} – ${A} steht es ${s}${h === a ? "" : `, ${lead}`}.`;
  if (m)
    return pick(
      [
        `Zwischenstand nach ${m}. Minute: ${H} – ${A} ${s}${h === a ? "" : `, ${lead}`}.`,
        `Es läuft die ${m}. Minute, zwischen ${H} und ${A} steht es ${s}${h === a ? " unentschieden" : `, ${lead}`}.`,
      ],
      i.id,
      "l",
    );
  return `Das Spiel läuft: ${H} – ${A} steht es ${s}${h === a ? "" : `, ${lead}`}.`;
}

function deGoals(i: ReportInput, live: boolean): string | null {
  if (!i.events || !goalsReliable(i)) return null;
  const sc = scorers(i.events);
  if (!sc.length) return null;
  const total = sc.reduce((n, s) => n + s.goals.length, 0);
  const side = (x: ReportSide) => (x === "home" ? i.home.name : i.away.name);
  if (total === 1) {
    const s = sc[0];
    return pick(
      [
        `Das ${live ? "bisher einzige" : "einzige"} Tor erzielte ${goalList(s, DE_W)} für ${side(s.side)}.`,
        `Den ${live ? "bisher einzigen" : "einzigen"} Treffer erzielte ${goalList(s, DE_W)} (${side(s.side)}).`,
      ],
      i.id,
      "g1",
    );
  }
  const bySide = (x: ReportSide) => sc.filter((s) => s.side === x);
  const list = (x: ReportSide) => bySide(x).map((s) => goalList(s, DE_W)).join(", ");
  const sides = (["home", "away"] as ReportSide[]).filter((x) => bySide(x).length);
  const v = live ? pick([1, 2], i.id, "g") : pick([0, 1, 2], i.id, "g");
  if (v === 0) {
    const parts = sides.map((x) => `für ${side(x)} ${bySide(x).length > 1 || bySide(x)[0].goals.length > 1 ? "trafen" : "traf"} ${list(x)}`);
    const t = parts.join(", ");
    return `${t.charAt(0).toUpperCase()}${t.slice(1)}.`;
  }
  if (v === 1) return `${live ? "Bisherige Torschützen" : "Torschützen"}: ${sides.map((x) => `${side(x)} – ${list(x)}`).join("; ")}.`;
  const chrono = sc
    .flatMap((s) => s.goals.map((g) => ({ s, g })))
    .sort((p, q) => minuteValue(p.g.minute) - minuteValue(q.g.minute))
    .map(({ s, g }) => `${g.minute} ${s.name}${g.kind === "penalty" ? ` (Elfmeter, ${side(s.side)})` : g.kind === "owngoal" ? ` (Eigentor, ${side(s.side)})` : ` (${side(s.side)})`}`);
  return `${live ? "Bisherige Torfolge" : "Torfolge"}: ${chrono.join(", ")}.`;
}

/**
 * Gelbe Karten je Team laut Teamstatistik – nur, wenn die Ereignisliste dieselben Zahlen ergibt.
 * (ESPN zählt Gelb-Rot nur als Rot; dann weichen Liste und Statistik ab → lieber nichts sagen.)
 */
export function yellowTotals(i: ReportInput): [number, number] | null {
  const y = i.cards?.yellow;
  if (!y || !i.events || y[0] + y[1] === 0) return null;
  const n = (s: ReportSide) => i.events!.filter((e) => e.kind === "yellow" && e.side === s).length;
  return n("home") === y[0] && n("away") === y[1] ? y : null;
}

function deCards(i: ReportInput): string[] {
  const out: string[] = [];
  const ev = i.events ?? [];
  const side = (x: ReportSide | null) => (x === "home" ? i.home.name : x === "away" ? i.away.name : "");
  const reds = ev.filter((e) => e.kind === "red" && e.name && e.name !== "?" && e.side);
  const pens = ev.filter((e) => e.kind === "pen-miss" && e.name && e.name !== "?" && e.side);
  const bits: string[] = [];
  if (reds.length) {
    const l = reds.map((e) => `${e.name} (${apos(e.minute)}, ${side(e.side)})`).join(", ");
    bits.push(reds.length === 1 ? pick([`Eine Rote Karte sah ${l}`, `Mit Rot vom Platz gestellt wurde ${l}`], i.id, "rc") : `Rote Karten sahen ${l}`);
  }
  if (pens.length) {
    const l = pens.map((e) => `${e.name} (${apos(e.minute)}, ${side(e.side)})`).join(", ");
    bits.push(pens.length === 1 ? `einen Elfmeter vergab ${l}` : `Elfmeter vergaben ${l}`);
  }
  if (bits.length) {
    const s = bits.join("; ");
    out.push(`${s.charAt(0).toUpperCase()}${s.slice(1)}.`);
  }
  const y = yellowTotals(i);
  if (y) {
    out.push(
      pick(
        [
          `Gelbe Karten: ${i.home.name} ${y[0]}, ${i.away.name} ${y[1]}.`,
          `Verwarnungen (Gelb): ${i.home.name} ${y[0]}, ${i.away.name} ${y[1]}.`,
        ],
        i.id,
        "yc",
      ),
    );
  }
  return out;
}

function deCroats(i: ReportInput): string | null {
  const c = (i.croats ?? []).slice(0, 4);
  if (!c.length) return null;
  const team = (x: ReportSide) => (x === "home" ? i.home.name : i.away.name);
  const role = (p: ReportCroat) => (p.role === "sub" ? "eingewechselt" : p.subbedOff ? "Startelf, ausgewechselt" : "Startelf");
  const rest = (i.croats ?? []).length - c.length;
  const l = c.map((p) => `${p.name} (${team(p.side)}, ${role(p)})`).join(", ") + (rest > 0 ? ` und ${rest} weitere` : "");
  return pick([`Kroaten im Einsatz: ${l}.`, `Aus kroatischer Sicht im Spiel: ${l}.`], i.id, "cr");
}

/** Nominativ oder Dativ („bei 35 Punkten“, „bei 1 Punkt“). */
export function dePts(n: number, dat = false) {
  if (n === 1) return "1 Punkt";
  return dat ? `${n} Punkten` : `${n} Punkte`;
}
function deRankBit(l: TableLine, style: "arrow" | "now"): string {
  if (l.rank == null || l.rankBefore == null) return "";
  if (l.rank === l.rankBefore) return style === "arrow" ? ` (bleibt auf Platz ${l.rank})` : ` und bleibt auf Platz ${l.rank}`;
  return style === "arrow" ? ` (Platz ${l.rankBefore} → ${l.rank})` : ` auf Platz ${l.rank}`;
}
function deTable(i: ReportInput): string | null {
  const t = i.table;
  if (!t) return null;
  const one = (name: string, l: TableLine) => {
    const same = l.rank != null && l.rank === l.rankBefore;
    const prev = l.rankBefore != null && l.rank != null && !same ? `, Platz ${l.rankBefore}` : "";
    return pick(
      [
        `${name} ${l.pointsBefore} → ${dePts(l.points)}${deRankBit(l, "arrow")}`,
        `${name} steht nun bei ${dePts(l.points, true)}${deRankBit(l, "now")} (vorher ${l.pointsBefore}${prev})`,
      ],
      i.id,
      `t${name}`,
    );
  };
  return `Tabelle (${t.league}): ${one(i.home.name, t.home)}; ${one(i.away.name, t.away)}.`;
}

/* ---------- Kroatisch ---------- */

const HR_W: Words = { pen: "jedanaesterac", own: "autogol" };

function hrResult(i: ReportInput): string {
  const H = i.home.name;
  const A = i.away.name;
  const h = i.home.score as number;
  const a = i.away.score as number;
  const s = `${h}:${a}`;
  const res = decided(i);
  const et = i.extraTime || hasPens(i) ? " nakon produžetaka" : "";
  let t: string;
  if (res === "draw") {
    if (h === 0 && !et)
      t = pick([`Utakmica ${H} – ${A} završila je bez golova, 0:0`, `${H} – ${A} 0:0: nije pao nijedan gol`], i.id, "r");
    else
      t = pick(
        [
          `Utakmica ${H} – ${A} završila je${et} neriješeno, ${s}`,
          `${H} – ${A} ${s}${et}: neriješeno`,
          `Rezultat utakmice ${H} – ${A} je${et} neriješen: ${s}`,
        ],
        i.id,
        "r",
      );
  } else if (res === "home") {
    t = pick(
      [
        `Utakmica ${H} – ${A} završila je${et} ${s}, pobjedu slavi ${H}`,
        `${H} – ${A} ${s}${et}: pobjeda domaćina`,
        `Domaćini su pobijedili${et} ${s} u utakmici ${H} – ${A}`,
      ],
      i.id,
      "r",
    );
  } else {
    t = pick(
      [
        `Utakmica ${H} – ${A} završila je${et} ${s}, pobjedu slavi ${A}`,
        `${H} – ${A} ${s}${et}: pobjeda gostiju`,
        `Gosti su pobijedili${et} ${s} u utakmici ${H} – ${A}`,
      ],
      i.id,
      "r",
    );
  }
  if (hasPens(i)) {
    const p = i.pens!.score;
    t += p ? `; izvođenje jedanaesteraca završilo je ${p[0]}:${p[1]}` : "; odluka je pala u izvođenju jedanaesteraca";
  }
  if (i.halfTime && !(h === 0 && a === 0)) {
    const [x, y] = i.halfTime;
    t += t.endsWith(")") ? `, poluvrijeme ${x}:${y}` : pick([` (poluvrijeme ${x}:${y})`, `, a na poluvremenu je bilo ${x}:${y}`], i.id, "ht");
  }
  return `${t}.`;
}

function hrLive(i: ReportInput): string {
  const H = i.home.name;
  const A = i.away.name;
  const h = i.home.score as number;
  const a = i.away.score as number;
  const s = `${h}:${a}`;
  const lead = h > a ? `vodi ${H}` : h < a ? `vodi ${A}` : "neriješeno je";
  const m = i.clock ? plainMinute(i.clock) : "";
  if (i.halftime) return `Poluvrijeme: ${H} – ${A} ${s}${h === a ? "" : `, ${lead}`}.`;
  if (m)
    return pick(
      [
        `Stanje u ${m}. minuti: ${H} – ${A} ${s}${h === a ? "" : `, ${lead}`}.`,
        `Utakmica je u tijeku, igra se ${m}. minuta: ${H} – ${A} ${s}${h === a ? ", neriješeno je" : `, ${lead}`}.`,
      ],
      i.id,
      "l",
    );
  return `Utakmica je u tijeku: ${H} – ${A} ${s}${h === a ? "" : `, ${lead}`}.`;
}

function hrGoals(i: ReportInput, live: boolean): string | null {
  if (!i.events || !goalsReliable(i)) return null;
  const sc = scorers(i.events);
  if (!sc.length) return null;
  const total = sc.reduce((n, s) => n + s.goals.length, 0);
  const side = (x: ReportSide) => (x === "home" ? i.home.name : i.away.name);
  if (total === 1) {
    const s = sc[0];
    return `${live ? "Dosad jedini" : "Jedini"} gol postigao je ${goalList(s, HR_W)} (${side(s.side)}).`;
  }
  const bySide = (x: ReportSide) => sc.filter((s) => s.side === x);
  const list = (x: ReportSide) => bySide(x).map((s) => goalList(s, HR_W)).join(", ");
  const sides = (["home", "away"] as ReportSide[]).filter((x) => bySide(x).length);
  if (pick([0, 1], i.id, "g") === 0) return `${live ? "Dosadašnji strijelci" : "Strijelci"}: ${sides.map((x) => `${side(x)} – ${list(x)}`).join("; ")}.`;
  const chrono = sc
    .flatMap((s) => s.goals.map((g) => ({ s, g })))
    .sort((p, q) => minuteValue(p.g.minute) - minuteValue(q.g.minute))
    .map(({ s, g }) => `${g.minute} ${s.name} (${g.kind === "penalty" ? `${HR_W.pen}, ` : g.kind === "owngoal" ? `${HR_W.own}, ` : ""}${side(s.side)})`);
  return `Redoslijed golova: ${chrono.join(", ")}.`;
}

function hrCards(i: ReportInput): string[] {
  const out: string[] = [];
  const ev = i.events ?? [];
  const side = (x: ReportSide | null) => (x === "home" ? i.home.name : x === "away" ? i.away.name : "");
  const reds = ev.filter((e) => e.kind === "red" && e.name && e.name !== "?" && e.side);
  const pens = ev.filter((e) => e.kind === "pen-miss" && e.name && e.name !== "?" && e.side);
  const bits: string[] = [];
  if (reds.length) {
    const l = reds.map((e) => `${e.name} (${apos(e.minute)}, ${side(e.side)})`).join(", ");
    bits.push(reds.length === 1 ? `Crveni karton dobio je ${l}` : `Crvene kartone dobili su ${l}`);
  }
  if (pens.length) {
    const l = pens.map((e) => `${e.name} (${apos(e.minute)}, ${side(e.side)})`).join(", ");
    bits.push(pens.length === 1 ? `jedanaesterac nije iskoristio ${l}` : `jedanaesterce nisu iskoristili ${l}`);
  }
  if (bits.length) {
    const s = bits.join("; ");
    out.push(`${s.charAt(0).toUpperCase()}${s.slice(1)}.`);
  }
  const y = yellowTotals(i);
  if (y) out.push(`Žutih kartona: ${i.home.name} ${y[0]}, ${i.away.name} ${y[1]}.`);
  return out;
}

function hrCroats(i: ReportInput): string | null {
  const c = (i.croats ?? []).slice(0, 4);
  if (!c.length) return null;
  const team = (x: ReportSide) => (x === "home" ? i.home.name : i.away.name);
  const role = (p: ReportCroat) => (p.role === "sub" ? "ušao s klupe" : p.subbedOff ? "početna postava, izašao" : "početna postava");
  const rest = (i.croats ?? []).length - c.length;
  const l = c.map((p) => `${p.name} (${team(p.side)}, ${role(p)})`).join(", ") + (rest > 0 ? ` i još ${rest}` : "");
  return `Hrvati u igri: ${l}.`;
}

const hrPts = (n: number) => `${n} ${hrPlural(n, "bod", "boda", "bodova")}`;
function hrTable(i: ReportInput): string | null {
  const t = i.table;
  if (!t) return null;
  const one = (name: string, l: TableLine) => {
    const ranks = l.rank != null && l.rankBefore != null;
    const same = ranks && l.rank === l.rankBefore;
    if (same) return `${name} je sada s ${hrPts(l.points)} i ostaje na ${l.rank}. mjestu (prije utakmice: ${hrPts(l.pointsBefore)})`;
    const place = ranks ? `na ${l.rank}. mjestu ` : "";
    const prev = ranks ? `${l.rankBefore}. mjesto, ` : "";
    return `${name} je sada ${place}s ${hrPts(l.points)} (prije utakmice: ${prev}${hrPts(l.pointsBefore)})`;
  };
  return `Tablica (${t.league}): ${one(i.home.name, t.home)}; ${one(i.away.name, t.away)}.`;
}

/* ---------- Einstieg ---------- */

export interface MatchReport {
  /** Sätze in Reihenfolge (2–4, bei fehlenden Daten weniger) */
  sentences: string[];
  live: boolean;
}

/**
 * Kurzbericht erzeugen. null = (noch) kein Bericht möglich (kein Ergebnis, Spiel nicht begonnen).
 * Beendet: Ergebnis, Halbzeit, Torschützen, Karten, Kroaten/Tabelle. Live: aktueller Stand + bisherige Tore/Karten.
 */
export function buildMatchReport(i: ReportInput): MatchReport | null {
  if (i.state !== "post" && i.state !== "in") return null;
  if (!scoresKnown(i)) return null;
  const hr = i.lang === "hr";
  const live = i.state === "in";
  const result = live ? (hr ? hrLive(i) : deLive(i)) : hr ? hrResult(i) : deResult(i);
  const goals = hr ? hrGoals(i, live) : deGoals(i, live);
  const cards = hr ? hrCards(i) : deCards(i);
  const tail = (hr ? hrTable(i) : deTable(i)) ?? (hr ? hrCroats(i) : deCroats(i));
  // höchstens 4 Sätze. Vorrang: Ergebnis, Tore, erste Kartenzeile, Tabelle/Kroaten, zweite Kartenzeile.
  const slots: Array<{ key: string; text: string | null }> = [
    { key: "result", text: result },
    { key: "goals", text: goals },
    { key: "card0", text: cards[0] ?? null },
    { key: "tail", text: tail },
    { key: "card1", text: cards[1] ?? null },
  ];
  const keep = new Set(slots.filter((x) => x.text).slice(0, 4).map((x) => x.key));
  const order = ["result", "goals", "card0", "card1", "tail"];
  const sentences = order.map((k) => slots.find((x) => x.key === k)!).filter((x) => keep.has(x.key)).map((x) => x.text as string);
  return { sentences, live };
}

export const reportText = (r: MatchReport | null) => (r ? r.sentences.join(" ") : "");

/* ---------- Aufbereitung der ESPN-Daten (Spielbericht-JSON, nur Lesen) ---------- */

interface RawEspnComp {
  homeAway?: string;
  score?: string | number;
  shootoutScore?: string | number;
  linescores?: Array<{ displayValue?: string | number }>;
  team?: { id?: string };
}
interface RawEspn {
  header?: { competitions?: Array<{ competitors?: RawEspnComp[]; status?: { type?: { shortDetail?: string; name?: string } } }> };
  boxscore?: { teams?: Array<{ team?: { id?: string }; statistics?: Array<{ name?: string; displayValue?: string }> }> };
}

export interface EspnExtra {
  halfTime: [number, number] | null;
  extraTime: boolean;
  pens: { score: [number, number] | null } | null;
  cards: { yellow: [number, number] | null; red: [number, number] | null } | null;
}

/**
 * Halbzeitstand, Verlängerung/Elfmeterschießen und Kartensummen aus dem ESPN-Spielbericht.
 * Halbzeitstand nur, wenn die Periodenwerte (ohne Elfmeterschießen) genau den Endstand ergeben.
 */
export function espnExtra(j: RawEspn, state: ReportInput["state"]): EspnExtra {
  const c = j.header?.competitions?.[0];
  const comps = c?.competitors ?? [];
  const home = comps.find((x) => x.homeAway === "home");
  const away = comps.find((x) => x.homeAway === "away");
  const n = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
  const detail = `${c?.status?.type?.shortDetail ?? ""} ${c?.status?.type?.name ?? ""}`.toUpperCase();
  const shootout = [n(home?.shootoutScore), n(away?.shootoutScore)];
  const pensDone = /PEN/.test(detail) && state === "post";
  const pens = pensDone ? { score: shootout[0] != null && shootout[1] != null ? ([shootout[0], shootout[1]] as [number, number]) : null } : null;
  const extraTime = state === "post" && (/AET|EXTRA/.test(detail) || pensDone);

  let halfTime: [number, number] | null = null;
  if (state === "post" && home && away) {
    const ls = (x: RawEspnComp) => (x.linescores ?? []).map((l) => n(l.displayValue));
    let h = ls(home);
    let a = ls(away);
    if (pensDone) {
      h = h.slice(0, -1);
      a = a.slice(0, -1);
    }
    const hs = n(home.score);
    const as = n(away.score);
    if (h.length >= 2 && h.length === a.length && !h.includes(null) && !a.includes(null) && hs != null && as != null) {
      const sumH = (h as number[]).reduce((p, q) => p + q, 0);
      const sumA = (a as number[]).reduce((p, q) => p + q, 0);
      if (sumH === hs && sumA === as) halfTime = [h[0] as number, a[0] as number];
    }
  }

  let cards: EspnExtra["cards"] = null;
  const teams = j.boxscore?.teams ?? [];
  const stat = (id: string | undefined, key: string) => {
    const v = teams.find((t) => t.team?.id === id)?.statistics?.find((s) => s.name === key)?.displayValue;
    return n(v);
  };
  const hid = home?.team?.id;
  const aid = away?.team?.id;
  if (hid && aid) {
    const pair = (k: string): [number, number] | null => {
      const x = stat(hid, k);
      const y = stat(aid, k);
      return x != null && y != null ? [x, y] : null;
    };
    const yellow = pair("yellowCards");
    const red = pair("redCards");
    if (yellow || red) cards = { yellow, red };
  }
  return { halfTime, extraTime, pens, cards };
}
