import { buildMatchReport, type MatchReport, type ReportCroat, type ReportEvent, type ReportInput, type ReportLang } from "./match-report";
import { dataLabel, type Lang } from "./i18n";
import type { Game } from "./sources/game";

/** Kurzbericht für ein Vereinsspiel (ESPN) oder ein HNL-Spiel (TheSportsDB) von /spiel/… – null, wenn nichts Belegtes zu sagen ist. */
export function reportFromGame(g: Game, lang: Lang): MatchReport | null {
  if (g.sport === "nba") return null;
  const nm = (n: string) => dataLabel(n, lang);
  const side = (s: "home" | "away") => (s === "home" ? g.home : g.away);
  const events: ReportEvent[] | null =
    g.sport === "hnl"
      ? null
      : g.events
          .filter((e) => !e.shootout && e.kind !== "sub")
          .map((e) => ({ kind: e.kind as ReportEvent["kind"], minute: e.minute, side: e.side, name: e.names[0] && e.names[0] !== "?" ? e.names[0] : null }));
  const croats: ReportCroat[] = [];
  for (const lu of g.lineups) {
    for (const p of lu.players) {
      if (!p.croat) continue;
      if (p.starter) croats.push({ name: p.name, side: lu.side, role: "start", subbedOff: p.subOut });
      else if (p.subIn) croats.push({ name: p.name, side: lu.side, role: "sub" });
    }
  }
  croats.sort((a, b) => (a.side === b.side ? 0 : a.side === "home" ? -1 : 1));
  const input: ReportInput = {
    id: `${g.league}-${g.id}`,
    lang: lang as ReportLang,
    state: g.state,
    home: { name: nm(side("home").name), score: g.home.score },
    away: { name: nm(side("away").name), score: g.away.score },
    halfTime: g.extra?.halfTime ?? null,
    extraTime: g.extra?.extraTime ?? false,
    pens: g.extra?.pens ?? null,
    clock: g.clock,
    halftime: g.halftime,
    events,
    cards: g.extra?.cards ?? null,
    croats,
    table: g.extra?.table ? { ...g.extra.table, league: nm(g.extra.table.league) } : null,
  };
  return buildMatchReport(input);
}
