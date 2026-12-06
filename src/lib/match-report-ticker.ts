import { buildMatchReport, type MatchReport, type ReportEvent, type ReportLang } from "./match-report";
import type { Ticker } from "./sources/live";

/** Kurzbericht für ein Länderspiel der Vatreni (/vatreni/spiel/…). */
export function reportFromTicker(tk: Ticker, names: { home: string; away: string }, lang: ReportLang): MatchReport | null {
  const sideOf = (id: string | null): "home" | "away" | null => (id === tk.home.id ? "home" : id === tk.away.id ? "away" : null);
  const events: ReportEvent[] = tk.events
    .filter((e) => !e.shootout && (e.kind === "goal" || e.kind === "penalty" || e.kind === "owngoal" || e.kind === "yellow" || e.kind === "red" || e.kind === "pen-miss"))
    .map((e) => ({ kind: e.kind as ReportEvent["kind"], minute: e.minute, side: sideOf(e.teamId), name: e.names[0] && e.names[0] !== "?" ? e.names[0] : null }));
  return buildMatchReport({
    id: `nt-${tk.eventId}`,
    lang,
    state: tk.state,
    home: { name: names.home, score: tk.home.score },
    away: { name: names.away, score: tk.away.score },
    halfTime: tk.extra?.halfTime ?? null,
    extraTime: tk.extra?.extraTime ?? false,
    pens: tk.extra?.pens ?? null,
    clock: tk.state === "in" && tk.clock && tk.clock !== "HT" ? tk.clock : null,
    halftime: tk.state === "in" && tk.clock === "HT",
    events,
    cards: tk.extra?.cards ?? null,
  });
}
