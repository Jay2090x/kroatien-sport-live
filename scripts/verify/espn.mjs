// Freie Referenzquelle ESPN (inoffizielle JSON-Endpunkte, kein Key) – gleiche Abrufe wie die Seite,
// aber unabhängig implementiert, damit ein Fehler in der Seite hier nicht mitläuft.
import { fetchJson, pMap } from "./core.mjs";

const SITE_API = "https://site.api.espn.com/apis/site/v2/sports/soccer";
const CRO = "477";

const leagueSlug = (e) => e.league?.slug ?? e.links?.map((l) => l.href?.match(/leagueAbbrev=([a-z0-9._]+)/i)?.[1]).find(Boolean);
const score = (c) => {
  const s = c?.score;
  if (s == null) return null;
  if (typeof s === "number") return s;
  if (typeof s === "string") return s.trim() === "" ? null : Number(s);
  return typeof s.value === "number" ? s.value : s.displayValue != null ? Number(s.displayValue) : null;
};
function stateOf(st) {
  const n = (st?.type?.name ?? "").toUpperCase();
  if (n.includes("POSTPONED") || n.includes("DELAYED")) return "postponed";
  if (n.includes("CANCEL") || n.includes("ABANDON")) return "cancelled";
  if (st?.type?.state === "in") return "in";
  if (st?.type?.state === "post" || st?.type?.completed) return "post";
  return "pre";
}
function mapEvent(e, countryDe, src) {
  const c = e.competitions?.[0];
  const home = c?.competitors?.find((x) => x.homeAway === "home");
  const away = c?.competitors?.find((x) => x.homeAway === "away");
  if (!home || !away || !e.date) return null;
  const isCro = (x) => x.team?.id === CRO || /croatia/i.test(x.team?.displayName ?? "");
  if (!isCro(home) && !isCro(away)) return null;
  const state = stateOf(c.status);
  const has = state === "in" || state === "post";
  const de = (n) => countryDe.get(n) ?? n;
  return {
    id: e.id,
    slug: leagueSlug(e),
    kickoff: new Date(e.date),
    state,
    status: c.status?.type?.name,
    home: de(home.team.displayName),
    away: de(away.team.displayName),
    croHome: isCro(home),
    hs: has ? score(home) : null,
    as: has ? score(away) : null,
    src: new Set([src]),
  };
}

/** Alle Kroatien-Spiele: Team-Ergebnisse + Team-Fixtures + Monats-Scoreboards (Fallback bei verzögertem Spielplan). */
export async function loadEspnMatches(countryDe) {
  const notes = [];
  const [results, fixtures] = await Promise.all([
    fetchJson(`${SITE_API}/all/teams/${CRO}/schedule`),
    fetchJson(`${SITE_API}/all/teams/${CRO}/schedule?fixture=true`),
  ]);
  const byId = new Map();
  const put = (e, src, slugHint) => {
    const m = mapEvent(e, countryDe, src);
    if (!m) return;
    if (!m.slug && slugHint) m.slug = slugHint;
    const old = byId.get(m.id);
    if (old) {
      m.src = new Set([...old.src, src]);
      if (src === "scoreboard") byId.set(m.id, m); // Scoreboard gewinnt (aktueller), wie auf der Seite
      else old.src = m.src;
    } else byId.set(m.id, m);
  };
  for (const e of results.events ?? []) put(e, "results");
  for (const e of fixtures.events ?? []) put(e, "fixtures");
  const now = Date.now();
  const slugs = new Set(["uefa.nations", "fifa.friendly"]);
  for (const m of byId.values()) if (m.slug && Math.abs(m.kickoff - now) <= 60 * 86400e3) slugs.add(m.slug);
  const d = new Date(now);
  const months = [-1, 0, 1].map((i) => {
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1));
    return `${x.getUTCFullYear()}${String(x.getUTCMonth() + 1).padStart(2, "0")}`;
  });
  const jobs = [...slugs].flatMap((s) => months.map((m) => [s, m]));
  const boards = await pMap(jobs, 6, async ([slug, m]) => {
    try {
      return { slug, evs: (await fetchJson(`${SITE_API}/${slug}/scoreboard?dates=${m}`)).events ?? [] };
    } catch (e) {
      notes.push(`Scoreboard ${slug} ${m}: ${e.message}`);
      return { slug, evs: [] };
    }
  });
  for (const b of boards) for (const e of b.evs) put(e, "scoreboard", b.slug);
  const matches = [...byId.values()].sort((a, b) => a.kickoff - b.kickoff);
  return { matches, notes };
}

export async function loadNlGroup(countryDe) {
  const j = await fetchJson("https://site.api.espn.com/apis/v2/sports/soccer/uefa.nations/standings");
  const g = (j.children ?? []).find((c) => c.standings?.entries?.some((e) => e.team?.id === CRO));
  if (!g) return null;
  const rows = g.standings.entries.map((e) => {
    const s = (n) => Number(e.stats?.find((x) => x.name === n)?.value ?? e.stats?.find((x) => x.name === n)?.displayValue ?? 0);
    const nm = e.team?.displayName ?? "?";
    return { rank: s("rank"), team: countryDe.get(nm) ?? nm, abbr: e.team?.abbreviation, p: s("gamesPlayed"), gf: s("pointsFor"), ga: s("pointsAgainst"), pts: s("points") };
  });
  rows.sort((a, b) => a.rank - b.rank);
  return { name: g.name, rows };
}

/** Live-Zustand eines Spiels aus dem ESPN-Spielbericht */
export async function espnSummary(slug, eventId) {
  const j = await fetchJson(`${SITE_API}/${slug}/summary?event=${eventId}`);
  const c = j.header?.competitions?.[0];
  const st = c?.status;
  return {
    state: stateOf(st),
    clock: st?.displayClock,
    status: st?.type?.name,
    home: c?.competitors?.find((x) => x.homeAway === "home")?.team?.displayName,
    away: c?.competitors?.find((x) => x.homeAway === "away")?.team?.displayName,
    hs: score(c?.competitors?.find((x) => x.homeAway === "home")),
    as: score(c?.competitors?.find((x) => x.homeAway === "away")),
  };
}

/** HNL-Live laut TheSportsDB-Livescore (Free-Key) */
export async function tsdbHnlLive() {
  const j = await fetchJson("https://www.thesportsdb.com/api/v1/json/123/livescore.php?s=Soccer");
  return (j.livescore ?? []).filter((e) => e.idLeague === "4629" || /croatian/i.test(e.strLeague ?? ""));
}
