import test from "node:test";
import assert from "node:assert/strict";
import { hnlTableEffect } from "./hnl-effect.ts";
import type { HnlMatch, HnlRow } from "./sources/hnl.ts";

// gleiche Reihung wie computeTable in sources/hnl.ts (Punkte, Tordifferenz, erzielte Tore, Name)
function computeTable(matches: HnlMatch[], teams: string[]): HnlRow[] {
  const rows = new Map<string, HnlRow>(teams.map((t) => [t, { rank: 0, team: t, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0 }]));
  for (const m of matches) {
    if (m.state !== "finished" || m.homeScore == null || m.awayScore == null) continue;
    const h = rows.get(m.home)!;
    const a = rows.get(m.away)!;
    h.played++;
    a.played++;
    h.goalsFor += m.homeScore;
    h.goalsAgainst += m.awayScore;
    a.goalsFor += m.awayScore;
    a.goalsAgainst += m.homeScore;
    if (m.homeScore > m.awayScore) h.points += 3;
    else if (m.homeScore < m.awayScore) a.points += 3;
    else {
      h.points++;
      a.points++;
    }
  }
  const sorted = [...rows.values()].sort((x, y) => y.points - x.points || y.goalsFor - y.goalsAgainst - (x.goalsFor - x.goalsAgainst) || y.goalsFor - x.goalsFor || x.team.localeCompare(y.team, "hr"));
  sorted.forEach((r, i) => (r.rank = i + 1));
  return sorted;
}

const M = (id: string, day: number, home: string, away: string, hs: number | null, as: number | null, state: HnlMatch["state"] = "finished", hour = 15): HnlMatch => ({
  id,
  round: 1,
  kickoff: `2026-12-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00.000Z`,
  home,
  away,
  homeScore: hs,
  awayScore: as,
  state,
});
const teams = ["A", "B", "C", "D"];

test("Tabellenwirkung mit Plätzen vorher/nachher", () => {
  const matches = [M("1", 1, "C", "D", 1, 0), M("2", 2, "A", "B", 3, 0), M("3", 5, "B", "C", 2, 0)];
  const table = computeTable(matches, teams);
  const eff = hnlTableEffect(matches, table, matches[2], computeTable)!;
  assert.ok(eff);
  // B: vorher 0 Punkte, nachher 3; C: vorher 3, nachher 3
  assert.equal(eff.home.pointsBefore, 0);
  assert.equal(eff.home.points, 3);
  assert.equal(eff.away.pointsBefore, 3);
  assert.equal(eff.away.points, 3);
});

test("Plätze entfallen bei Punktgleichheit, Punkte bleiben", () => {
  const matches = [M("1", 1, "C", "D", 1, 0), M("2", 2, "A", "B", 3, 0), M("3", 5, "B", "C", 2, 0)];
  const eff = hnlTableEffect(matches, computeTable(matches, teams), matches[2], computeTable)!;
  assert.equal(eff.home.rank, null); // B und C haben nachher beide 3 Punkte
  assert.equal(eff.away.rank, null);
});

test("eindeutige Plätze werden genannt", () => {
  const matches = [M("1", 1, "A", "B", 1, 0), M("2", 1, "C", "D", 0, 0), M("3", 8, "B", "A", 0, 4)];
  const table = computeTable(matches, teams);
  const eff = hnlTableEffect(matches, table, matches[2], computeTable)!;
  assert.equal(eff.away.points, 6);
  assert.equal(eff.away.pointsBefore, 3);
  // A: vorher 3 Punkte (Platz 1, eindeutig), nachher 6 (Platz 1)
  assert.equal(eff.away.rankBefore, 1);
  assert.equal(eff.away.rank, 1);
});

test("später gespieltes Spiel eines Teams → keine Wirkung (Tabelle wäre schon weiter)", () => {
  const matches = [M("1", 1, "A", "B", 1, 0), M("2", 8, "B", "C", 0, 4), M("3", 9, "A", "D", 2, 2)];
  assert.equal(hnlTableEffect(matches, computeTable(matches, teams), matches[0], computeTable), null); // A und B spielten danach erneut
  assert.ok(hnlTableEffect(matches, computeTable(matches, teams), matches[2], computeTable)); // das jüngste Spiel von A und D
});

test("laufendes Spiel eines Teams, nicht beendetes oder unbekanntes Spiel → null", () => {
  const live = [M("1", 1, "A", "B", 1, 0), M("2", 8, "A", "C", 1, 1, "live")];
  assert.equal(hnlTableEffect(live, computeTable(live, teams), live[0], computeTable), null);
  const sched = [M("1", 8, "A", "B", null, null, "scheduled")];
  assert.equal(hnlTableEffect(sched, computeTable(sched, teams), sched[0], computeTable), null);
});

test("angezeigte Tabelle weicht von der Berechnung ab → null (nichts raten)", () => {
  const matches = [M("1", 1, "A", "B", 1, 0)];
  const table = computeTable(matches, teams).map((r) => (r.team === "A" ? { ...r, points: r.points + 1 } : r));
  assert.equal(hnlTableEffect(matches, table, matches[0], computeTable), null);
});

test("gleichzeitiges Spiel in der Liga → Plätze entfallen, Punkte bleiben", () => {
  const matches = [M("1", 8, "A", "B", 1, 0), M("2", 8, "C", "D", 2, 0)];
  const eff = hnlTableEffect(matches, computeTable(matches, teams), matches[0], computeTable)!;
  assert.equal(eff.home.rank, null);
  assert.equal(eff.home.points, 3);
});

test("Spiele im Abstand von unter 2 Stunden gelten als gleichzeitig (Plätze entfallen)", () => {
  const matches = [M("1", 8, "A", "B", 1, 0, "finished", 15), M("2", 8, "C", "D", 2, 0, "finished", 16)];
  const eff = hnlTableEffect(matches, computeTable(matches, teams), matches[0], computeTable)!;
  assert.equal(eff.home.rank, null);
  assert.equal(eff.home.points, 3);
});

test("Spiele 2 Stunden oder mehr auseinander gelten nicht als gleichzeitig", () => {
  // typischer HNL-Spieltag: 15:00 und 18:00 (3 h) – Plätze dürfen genannt werden, wenn eindeutig
  const matches = [
    M("1", 1, "A", "B", 1, 0, "finished", 15),
    M("2", 8, "A", "C", 1, 0, "finished", 15),
    M("3", 8, "B", "D", 1, 0, "finished", 18),
  ];
  const table = computeTable(matches, teams);
  const at15 = hnlTableEffect(matches, table, matches[1], computeTable)!;
  assert.equal(at15.home.points, 6);
  assert.equal(at15.home.rank, 1);
  assert.equal(at15.home.rankBefore, 1);
  // genau 2 h Abstand: Fenster ist < 2 h, also nicht gleichzeitig
  const at2h = [
    M("1", 1, "A", "B", 1, 0, "finished", 15),
    M("2", 8, "A", "C", 1, 0, "finished", 15),
    M("3", 8, "B", "D", 1, 0, "finished", 17),
  ];
  const eff2 = hnlTableEffect(at2h, computeTable(at2h, teams), at2h[1], computeTable)!;
  assert.equal(eff2.home.points, 6);
  assert.equal(eff2.home.rank, 1);
});
