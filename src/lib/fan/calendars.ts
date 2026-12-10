import { cachedSource, REVALIDATE } from "../cache";
import { dataLabel, type Lang } from "../i18n";
import { SITE } from "../site";
import { formatKickoff } from "../time";
import { loadEspnCroatiaMatches } from "../sources/espn";
import { getCroClubEuropeGames } from "../sources/abroad";
import { buildIcs, type IcsEvent } from "./ics";

const DAY = 86_400_000;

export interface CalendarFeed {
  ics: string;
  upcoming: Array<{ start: string; summary: string }>;
}

/**
 * „Nächste Termine“ auf /kalender: nur Termine ab jetzt, chronologisch, höchstens `limit`.
 * (Die .ics-Datei selbst behält vergangene Spiele der letzten Monate als Historie.)
 */
export function upcomingEvents<T extends { start: string }>(events: T[], now: number, limit = 5): T[] {
  return events
    .filter((e) => {
      const t = Date.parse(e.start);
      return Number.isFinite(t) && t >= now;
    })
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .slice(0, limit);
}

export async function vatreniCalendar(lang: Lang, now = Date.now()): Promise<CalendarFeed | null> {
  const nt = await cachedSource(["nt", "espn"], REVALIDATE.default, loadEspnCroatiaMatches);
  if (!nt) return null;
  const de = lang === "de";
  const events: IcsEvent[] = nt.data.matches
    .filter((m) => Date.parse(m.kickoff) >= now - 180 * DAY)
    .map((m) => {
      const score = m.state === "post" && m.homeScore != null ? ` ${m.homeScore}:${m.awayScore}` : "";
      const comp = dataLabel(m.competition, lang);
      return {
        uid: `${m.id}@kroatien-sport-live`,
        start: m.kickoff,
        durationMin: 120,
        summary: `${dataLabel(m.home, lang)} – ${dataLabel(m.away, lang)}${score} (${comp})`,
        location: m.venue,
        description: de
          ? `${comp} · Anstoß ${formatKickoff(m.kickoff, "de")} Uhr. Live-Ticker: ${SITE.url}/live · Quelle: ESPN. Alle Angaben ohne Gewähr.`
          : `${comp} · Početak ${formatKickoff(m.kickoff, "hr")}. Prijenos uživo: ${SITE.url}/hr/live · Izvor: ESPN. Bez jamstva točnosti.`,
        url: `${SITE.url}${de ? "/live" : "/hr/live"}`,
        status: m.state === "cancelled" ? "CANCELLED" : m.state === "postponed" ? "TENTATIVE" : "CONFIRMED",
      } satisfies IcsEvent;
    });
  const ics = buildIcs({
    name: de ? "Vatreni – Länderspiele" : "Vatreni – utakmice reprezentacije",
    description: de
      ? "Alle Spiele der kroatischen Nationalmannschaft (Kroatien Sport Live, Quelle: ESPN)"
      : "Sve utakmice hrvatske reprezentacije (Kroatien Sport Live, izvor: ESPN)",
    events,
    now,
  });
  return {
    ics,
    upcoming: upcomingEvents(events, now).map((e) => ({ start: e.start, summary: e.summary })),
  };
}

export async function europeCalendar(now = Date.now()): Promise<CalendarFeed | null> {
  const data = await getCroClubEuropeGames(now);
  if (!data) return null;
  const events: IcsEvent[] = data.games.map((g) => ({
    uid: `espn-${g.id}@kroatien-sport-live`,
    start: g.kickoff,
    durationMin: 120,
    summary: `${g.home} – ${g.away}${g.state === "post" && g.homeScore != null ? ` ${g.homeScore}:${g.awayScore}` : ""} (${g.competition})`,
    description: `${g.competition} · Quelle/izvor: ESPN · ${SITE.url}/legionaere#europacup`,
    url: `${SITE.url}/legionaere#europacup`,
    status: g.state === "cancelled" ? "CANCELLED" : g.state === "postponed" ? "TENTATIVE" : "CONFIRMED",
  }));
  return {
    ics: buildIcs({
      name: "Kroatische Klubs im Europacup / Hrvatski klubovi u Europi",
      description: "Dinamo, Hajduk, Rijeka & Co. in Champions League, Europa League und Conference League (Quelle: ESPN)",
      events,
      now,
    }),
    upcoming: upcomingEvents(events, now).map((e) => ({ start: e.start, summary: e.summary })),
  };
}
