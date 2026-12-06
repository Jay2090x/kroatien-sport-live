import type { HnlMatch, HnlRow } from "./sources/hnl";
import type { TableLine } from "./match-report";

export type ReportTable = { league: string; home: TableLine; away: TableLine };

/**
 * Tabellenwirkung eines HNL-Spiels (Punkte/Platz vorher und nachher) – nur wenn belegt:
 *  - das Spiel ist beendet und für beide Teams das jeweils letzte gewertete Spiel (sonst wäre die Tabelle schon weiter),
 *  - die aus den Spielen berechnete Tabelle stimmt mit der angezeigten überein,
 *  - Plätze (vorher/nachher) nur, wenn eindeutig: keine Punktgleichheit (Tiebreaks wären Raten), kein gleichzeitiges Spiel,
 *    und der Platz nach dem Spiel entspricht dem aktuellen Tabellenplatz.
 */
export function hnlTableEffect(matches: HnlMatch[], table: HnlRow[], m: HnlMatch, computeTable: (matches: HnlMatch[], teams: string[]) => HnlRow[]): ReportTable | null {
  if (m.state !== "finished" || m.homeScore == null || m.awayScore == null || !m.kickoff) return null;
  const k = Date.parse(m.kickoff);
  if (!Number.isFinite(k)) return null;
  const mine = (x: HnlMatch) => x.home === m.home || x.away === m.home || x.home === m.away || x.away === m.away;
  const laterOrOpen = matches.some((x) => {
    if (x.id === m.id || !mine(x)) return false;
    if (x.state === "live") return true;
    if (x.state !== "finished") return false;
    const kx = x.kickoff ? Date.parse(x.kickoff) : NaN;
    return !Number.isFinite(kx) || kx >= k;
  });
  if (laterOrOpen) return null;
  const teams = table.map((r) => r.team);
  if (!teams.includes(m.home) || !teams.includes(m.away)) return null;
  const full = computeTable(matches, teams);
  const shown = new Map(table.map((r) => [r.team, r]));
  for (const t of [m.home, m.away]) {
    const a = full.find((r) => r.team === t);
    const s = shown.get(t);
    if (!a || !s || a.points !== s.points || a.played !== s.played) return null;
  }
  // Tabellen zum Zeitpunkt des Spiels (nur gewertete Spiele bis Anstoß bzw. inklusive dieses Spiels)
  const done = matches.filter((x) => x.state === "finished" && x.homeScore != null && x.awayScore != null);
  const times = done.map((x) => (x.kickoff ? Date.parse(x.kickoff) : NaN));
  const timesOk = times.every((x) => Number.isFinite(x));
  const concurrent = done.some((x, i) => x.id !== m.id && Math.abs(times[i] - k) < 2 * 3600_000);
  const before = computeTable(done.filter((x, i) => x.id !== m.id && times[i] < k), teams);
  const after = computeTable(done.filter((x, i) => times[i] <= k), teams);
  const line = (t: string): TableLine | null => {
    const a = after.find((r) => r.team === t);
    const b = before.find((r) => r.team === t);
    const cur = shown.get(t);
    if (!a || !b || !cur) return null;
    const unique = (rows: HnlRow[], r: HnlRow) => rows.filter((x) => x.points === r.points).length === 1;
    // Platz nur, wenn eindeutig (keine Punktgleichheit, kein gleichzeitiges Spiel) und der Platz nach dem Spiel dem aktuellen Tabellenplatz entspricht
    const ranked = timesOk && !concurrent && unique(after, a) && unique(before, b) && a.rank === cur.rank;
    return { points: cur.points, pointsBefore: b.points, rank: ranked ? a.rank : null, rankBefore: ranked ? b.rank : null };
  };
  const home = line(m.home);
  const away = line(m.away);
  return home && away ? { league: "SuperSport HNL", home, away } : null;
}
