import { cachedSource, REVALIDATE, type Sourced } from "../cache";
import { fetchJson } from "../http";
import { hnlTeam } from "../names";
import { mapLimit } from "../async";
import { clubKey, getOfficialSchedule, type OfficialHnlMatch } from "./hnl-official";

/**
 * SuperSport HNL über TheSportsDB (Free-Key "123", kein Konto nötig).
 * Die Tabelle wird aus den Rundenergebnissen selbst berechnet, weil der
 * Free-Key bei lookuptable nur die Top 5 liefert.
 */
const TSDB = "https://www.thesportsdb.com/api/v1/json/123";
export const HNL_LEAGUE_ID = "4629";
const ROUNDS_PER_SEASON = 36; // 10 Teams, je 4 Duelle

interface TsdbEvent {
  idEvent: string;
  strHomeTeam: string;
  strAwayTeam: string;
  intHomeScore: string | null;
  intAwayScore: string | null;
  intRound: string | null;
  strTimestamp: string | null;
  dateEvent: string | null;
  strTime: string | null;
  strStatus: string | null;
  strPostponed: string | null;
}

export type HnlState = "finished" | "live" | "scheduled" | "postponed";

export interface HnlMatch {
  id: string;
  round: number;
  kickoff: string | null;
  home: string;
  away: string;
  homeScore: number | null;
  awayScore: number | null;
  state: HnlState;
}

export interface HnlRow {
  rank: number;
  team: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
}

export interface HnlData {
  season: string;
  table: HnlRow[];
  currentRound: number;
  currentRoundMatches: HnlMatch[];
  previousRound: number | null;
  previousRoundMatches: HnlMatch[];
  postponed: HnlMatch[];
  /** Nachholspiele früherer Runden mit neuem Termin (noch nicht gespielt) */
  catchUp: HnlMatch[];
  /** alle Saisonspiele (für die Spielerseite) */
  matches: HnlMatch[];
  /** true = Anstoßzeiten/Verlegungen mit dem offiziellen Spielplan (hnl.hr) abgeglichen */
  officialSchedule: boolean;
}

const FINISHED = new Set(["FT", "AET", "PEN", "MATCH FINISHED", "AFTER EXTRA TIME", "AFTER PENALTIES"]);
const POSTPONED = new Set(["PST", "POSTPONED", "CANC", "CANCELLED", "ABD", "ABANDONED", "SUSP"]);
const LIVE = new Set(["1H", "2H", "HT", "ET", "BT", "P", "LIVE", "IN PLAY"]);

function kickoffOf(e: TsdbEvent): string | null {
  if (e.strTimestamp) return new Date(`${e.strTimestamp.replace(/Z$/, "")}Z`).toISOString();
  if (e.dateEvent) return new Date(`${e.dateEvent}T${e.strTime || "00:00:00"}Z`).toISOString();
  return null;
}

function num(v: string | null): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Anstoßzeiten und Verlegungen aus dem offiziellen HNL-Spielplan übernehmen.
 * TheSportsDB hat oft Platzhalter-Zeiten bzw. "PST" für Spiele, die die HNL nur
 * verlegt (neu angesetzt) hat. Ergebnisse bleiben unverändert von TheSportsDB.
 */
export function applyOfficialSchedule(events: TsdbEvent[], official: OfficialHnlMatch[] | null): TsdbEvent[] {
  if (!official?.length) return events;
  const byKey = new Map(official.map((o) => [`${o.round}|${clubKey(o.home)}|${clubKey(o.away)}`, o]));
  return events.map((e) => {
    const o = byKey.get(`${Number(e.intRound) || 0}|${clubKey(e.strHomeTeam)}|${clubKey(e.strAwayTeam)}`);
    if (!o?.kickoff) return e;
    const iso = o.kickoff.replace(/\.\d{3}Z$/, "");
    const fixed: TsdbEvent = { ...e, strTimestamp: iso, dateEvent: iso.slice(0, 10), strTime: iso.slice(11) };
    const status = (e.strStatus ?? "").toUpperCase().trim();
    const noScore = num(e.intHomeScore) == null && num(e.intAwayScore) == null && o.homeScore == null && o.awayScore == null;
    // Von der HNL neu angesetzt (Datum + Uhrzeit, noch kein Ergebnis) → nicht mehr "verschoben"
    if ((POSTPONED.has(status) || e.strPostponed === "yes") && noScore && !/^(CANC|CANCELLED|ABD|ABANDONED)$/.test(status)) {
      fixed.strStatus = "NS";
      fixed.strPostponed = "no";
    }
    return fixed;
  });
}

/**
 * `dataAt` = Abrufzeitpunkt der Rohdaten. Ein Spiel ohne Ergebnis gilt nur dann als
 * verschoben, wenn es schon zum Abrufzeitpunkt längst vorbei war – sonst sind die Daten
 * einfach älter als das Spiel (unstable_cache liefert nach langer Pause zuerst den alten
 * Stand: Preview 01.12.2026 zeigte die gespielte 15. Runde mit Stand 25.11. als "Verschoben").
 */
export function mapTsdbEvent(e: TsdbEvent, now = Date.now(), dataAt = now): HnlMatch {
  const kickoff = kickoffOf(e);
  const status = (e.strStatus ?? "").toUpperCase().trim();
  const hs = num(e.intHomeScore);
  const as = num(e.intAwayScore);
  const started = kickoff ? Date.parse(kickoff) <= now : false;
  let state: HnlState;
  if (POSTPONED.has(status) || e.strPostponed === "yes") state = "postponed";
  else if (FINISHED.has(status) && hs != null && as != null) state = "finished";
  else if (LIVE.has(status)) state = "live";
  else if (hs != null && as != null && kickoff && Date.parse(kickoff) < now - 3 * 3600_000)
    state = "finished"; // Ergebnis vorhanden, Status fehlt
  else if (started && kickoff && Date.parse(kickoff) < now - 3 * 3600_000)
    // längst vorbei, aber kein Ergebnis → verschoben; waren die Daten älter, Ergebnis noch offen
    state = Date.parse(kickoff) < Math.min(now, dataAt) - 3 * 3600_000 ? "postponed" : "scheduled";
  else state = started ? "live" : "scheduled";

  return {
    id: e.idEvent,
    round: Number(e.intRound) || 0,
    kickoff,
    home: hnlTeam(e.strHomeTeam),
    away: hnlTeam(e.strAwayTeam),
    homeScore: state === "scheduled" || state === "postponed" ? null : hs,
    awayScore: state === "scheduled" || state === "postponed" ? null : as,
    state,
  };
}

/**
 * Ist eine Runde bis auf Nachholspiele abgeschlossen? Offene Spiele zählen nur dann
 * nicht, wenn sie in der Minderheit sind und verschoben bzw. deutlich (>7 Tage) nach dem
 * letzten gespielten Spiel der Runde angesetzt sind – ein Sonntagsspiel derselben Runde
 * hält die Runde also weiter offen, ein Nachholspiel Monate später nicht.
 */
const CATCH_UP_GAP_MS = 7 * 24 * 3600_000;
export function roundDone(events: TsdbEvent[], now: number): boolean {
  if (!events.length) return false;
  const ms = events.map((e) => mapTsdbEvent(e, now));
  const open = ms.filter((m) => m.state !== "finished");
  if (!open.length) return true;
  if (open.length * 2 >= ms.length) return false;
  const kicks = ms.filter((m) => m.state === "finished" && m.kickoff).map((m) => Date.parse(m.kickoff!));
  if (!kicks.length) return false;
  const last = Math.max(...kicks);
  return open.every((m) => m.state === "postponed" || !m.kickoff || Date.parse(m.kickoff) - last > CATCH_UP_GAP_MS);
}

/**
 * Laufende Runde bestimmen. TheSportsDB (eventsnextleague, Free-Key: nur 1 Spiel) nennt
 * das zeitlich nächste Spiel – ist das ein Nachholspiel (30.11.2026: Rijeka – Dinamo aus
 * der 2. Runde am 03.12.), wäre "nächste Runde" = 2 und Tabelle/Runden würden nur aus
 * Runde 1–2 berechnet. Daher ab dort weiterzählen, solange die Runde abgeschlossen ist
 * und die folgende Runde Spiele hat. `null` von load = Runde nicht verfügbar.
 */
export async function resolveCurrentRound(
  nextRound: number,
  load: (r: number) => Promise<TsdbEvent[] | null> | TsdbEvent[] | null,
  now: number
): Promise<number> {
  if (nextRound <= 0) return ROUNDS_PER_SEASON;
  let r = Math.min(ROUNDS_PER_SEASON, nextRound);
  while (r < ROUNDS_PER_SEASON) {
    const evs = await load(r);
    // Runde nicht abrufbar → Fehler statt hier aufzuhören: lokaler Build 01.12.2026 mit
    // hnl.hr- und TheSportsDB-Timeout (Startrunde 2 = Nachholspiel) ergab sonst wieder die
    // Tabelle aus Runde 1–2 mit frischem "Stand".
    if (!evs) throw new Error(`HNL: round ${r} unavailable`);
    if (!roundDone(evs, now)) break;
    const nxt = await load(r + 1);
    if (!nxt) throw new Error(`HNL: round ${r + 1} unavailable`);
    if (!nxt.length) break;
    r++;
  }
  return r;
}

export function computeTable(matches: HnlMatch[], teams: string[]): HnlRow[] {
  const rows = new Map<string, HnlRow>();
  const row = (t: string) => {
    let r = rows.get(t);
    if (!r) {
      r = { rank: 0, team: t, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0 };
      rows.set(t, r);
    }
    return r;
  };
  teams.forEach(row);
  for (const m of matches) {
    if (m.state !== "finished" || m.homeScore == null || m.awayScore == null) continue;
    const h = row(m.home);
    const a = row(m.away);
    h.played++;
    a.played++;
    h.goalsFor += m.homeScore;
    h.goalsAgainst += m.awayScore;
    a.goalsFor += m.awayScore;
    a.goalsAgainst += m.homeScore;
    if (m.homeScore > m.awayScore) {
      h.won++;
      a.lost++;
      h.points += 3;
    } else if (m.homeScore < m.awayScore) {
      a.won++;
      h.lost++;
      a.points += 3;
    } else {
      h.drawn++;
      a.drawn++;
      h.points++;
      a.points++;
    }
  }
  // Sortierung: Punkte, Tordifferenz, erzielte Tore (vereinfachte Reihung)
  const sorted = [...rows.values()].sort(
    (x, y) =>
      y.points - x.points ||
      y.goalsFor - y.goalsAgainst - (x.goalsFor - x.goalsAgainst) ||
      y.goalsFor - x.goalsFor ||
      x.team.localeCompare(y.team, "hr")
  );
  sorted.forEach((r, i) => (r.rank = i + 1));
  return sorted;
}

async function getSeason(): Promise<string> {
  const res = await cachedSource(["hnl", "season"], REVALIDATE.day, async () => {
    const json = await fetchJson<{ leagues?: Array<{ strCurrentSeason?: string }> }>(
      `${TSDB}/lookupleague.php?id=${HNL_LEAGUE_ID}`
    );
    const s = json.leagues?.[0]?.strCurrentSeason;
    if (!s || !/^\d{4}-\d{4}$/.test(s)) throw new Error("TSDB: no current season");
    return s;
  });
  if (res) return res.data;
  const now = new Date();
  const y = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return `${y}-${y + 1}`;
}

async function getNextRound(): Promise<number | null> {
  const res = await cachedSource(["hnl", "next-round"], REVALIDATE.hnl, async () => {
    const json = await fetchJson<{ events?: TsdbEvent[] | null }>(
      `${TSDB}/eventsnextleague.php?id=${HNL_LEAGUE_ID}`
    );
    const r = Number(json.events?.[0]?.intRound);
    // 0 = Saisonende / keine angesetzten Spiele
    return Number.isFinite(r) && r > 0 ? r : 0;
  });
  return res ? res.data : null;
}

async function loadRound(season: string, round: number): Promise<TsdbEvent[]> {
  // Timeouts/Retries: fetchJson erkennt thesportsdb.com → 3s, 0 Retries (Fail-Fast für ISR).
  const json = await fetchJson<{ events?: TsdbEvent[] | null }>(
    `${TSDB}/eventsround.php?id=${HNL_LEAGUE_ID}&r=${round}&s=${season}`
  );
  return json.events ?? [];
}

/** Rundendaten mit gestaffelter Revalidierung (alte, abgeschlossene Runden selten). */
function getRound(season: string, round: number, old: boolean) {
  return cachedSource(
    ["hnl", "round", season, String(round), old ? "old" : "recent"],
    old ? REVALIDATE.hnlOldRound : REVALIDATE.hnl,
    () => loadRound(season, round)
  );
}

export async function loadHnl(now = Date.now(), official: OfficialHnlMatch[] | null = null): Promise<Sourced<HnlData>> {
  const season = await getSeason();
  const nextRound = await getNextRound();
  if (nextRound === null) throw new Error("TSDB: next round unknown");
  const raw = nextRound === 0 ? ROUNDS_PER_SEASON : Math.min(ROUNDS_PER_SEASON, nextRound);
  // Runde laden: weit zurückliegende Runden (abgeschlossen) selten, Runden mit offenen
  // Spielen (Nachholspiele) und die letzten Runden stündlich.
  const fetchRound = async (r: number, current: number) => {
    if (r >= current - 3) return getRound(season, r, false);
    const archived = await getRound(season, r, true);
    const open = archived?.data.some((e) => mapTsdbEvent(e, now).state !== "finished");
    return open ? ((await getRound(season, r, false)) ?? archived) : archived;
  };
  // Startwert: höchste Runde mit Ergebnis laut hnl.hr (spart das schrittweise Abfragen
  // ab einem Nachholspiel der 2. Runde – aus Vercel ist jeder TheSportsDB-Abruf teuer).
  // Nur Runden, in denen die Mehrheit gespielt ist (ein vorgezogenes Einzelspiel zählt nicht).
  const perRound = new Map<number, { n: number; played: number }>();
  for (const o of official ?? []) {
    const c = perRound.get(o.round) ?? { n: 0, played: 0 };
    c.n++;
    if (o.homeScore != null) c.played++;
    perRound.set(o.round, c);
  }
  const playedRounds = [...perRound].filter(([, c]) => c.played * 2 > c.n).map(([r]) => r);
  const hint = playedRounds.length ? Math.min(ROUNDS_PER_SEASON, Math.max(...playedRounds)) : 0;
  const current = await resolveCurrentRound(
    raw > 0 ? Math.max(raw, hint) : raw,
    async (r) => (await fetchRound(r, r + 4))?.data ?? null,
    now
  );
  const lastRound = current;

  const roundNumbers = Array.from({ length: lastRound }, (_, k) => k + 1);
  const rounds = await mapLimit(roundNumbers, 4, (r) => fetchRound(r, current));
  const missing = roundNumbers.filter((_, k) => rounds[k] === null);
  if (missing.length) throw new Error(`TSDB: rounds missing (${missing.join(",")})`);

  // "Stand" = ältester Abruf der laufenden (stündlich aktualisierten) Runden
  const fetchedAt = rounds
    .filter((_, k) => roundNumbers[k] >= current - 3)
    .map((r) => r?.fetchedAt ?? new Date(now).toISOString())
    .sort()[0];
  const md = await applyMatchday(rounds.flatMap((r) => r?.data ?? []), now);
  return {
    data: buildHnl(season, current, md.events, now, official, Date.parse(fetchedAt)),
    fetchedAt: md.fetchedAt ?? fetchedAt,
  };
}

/** Tabelle, aktuelle/letzte Runde und Nachholspiele aus den Rohdaten berechnen. */
function buildHnl(
  season: string,
  current: number,
  events: TsdbEvent[],
  now: number,
  official: OfficialHnlMatch[] | null = null,
  dataAt = now
): HnlData {
  const all = applyOfficialSchedule(events, official).map((e) =>
    mapTsdbEvent(e, now, Number.isFinite(dataAt) ? dataAt : now)
  );
  if (all.length < 5) throw new Error("TSDB: too few events");

  const teams = [...new Set(all.flatMap((m) => [m.home, m.away]))];
  if (teams.length < 8 || teams.length > 12) throw new Error(`TSDB: unexpected team count ${teams.length}`);

  const table = computeTable(all, teams);
  const byKick = (a: HnlMatch, b: HnlMatch) =>
    (a.kickoff ? Date.parse(a.kickoff) : 0) - (b.kickoff ? Date.parse(b.kickoff) : 0);
  const currentRoundMatches = all.filter((m) => m.round === current).sort(byKick);
  const previousRound = current > 1 ? current - 1 : null;
  const previousRoundMatches = previousRound
    ? all.filter((m) => m.round === previousRound && m.state !== "postponed").sort(byKick)
    : [];
  const postponed = all.filter((m) => m.state === "postponed").sort((a, b) => a.round - b.round);
  const catchUp = all
    .filter((m) => m.round < current && (m.state === "scheduled" || m.state === "live"))
    .sort(byKick);

  return {
    season,
    table,
    currentRound: current,
    currentRoundMatches,
    previousRound,
    previousRoundMatches,
    postponed,
    catchUp,
    matches: all,
    officialSchedule: !!official?.length,
  };
}

/**
 * Schnappschuss vom Branch `data` (GitHub Action holt TheSportsDB alle 30 Min.
 * mit Geduld bei Rate-Limits ab, siehe scripts/snapshot-hnl.mjs).
 * Aus Vercel heraus liefert TheSportsDB oft 429/Timeouts – dann fehlte die HNL ganz.
 */
const SNAPSHOT_URL =
  "https://raw.githubusercontent.com/Jay2090x/kroatien-sport-live/data/hnl-snapshot.json";
/** Jünger als das → direkt verwenden, ohne TheSportsDB aus Vercel zu fragen. */
const SNAPSHOT_FRESH_MS = 2 * 3600_000;
/** Älter als das → gar nicht mehr anzeigen (lieber "keine Daten" als alte Tabelle). */
const SNAPSHOT_MAX_AGE_MS = 3 * 24 * 3600_000;

interface HnlSnapshot {
  league: string;
  season: string;
  nextRound: number;
  fetchedAt: string;
  events: TsdbEvent[];
}

async function getSnapshot(): Promise<HnlSnapshot | null> {
  const res = await cachedSource(["hnl", "snapshot"], 600, async () => {
    const snap = await fetchJson<HnlSnapshot>(SNAPSHOT_URL);
    if (
      snap?.league !== HNL_LEAGUE_ID ||
      !/^\d{4}-\d{4}$/.test(snap.season ?? "") ||
      !Number.isFinite(Date.parse(snap.fetchedAt)) ||
      !Array.isArray(snap.events) ||
      snap.events.length < 5
    ) {
      throw new Error("HNL snapshot: invalid");
    }
    return snap;
  });
  return res ? res.data : null;
}

/**
 * Laufende Runde aus dem Schnappschuss. Ältere Schnappschüsse enden bei der von
 * TheSportsDB genannten "nächsten" Runde – war das ein Nachholspiel (30.11.2026: Runde 2),
 * fehlen die späteren Runden: dann Fehler, damit direkt geladen wird statt einer
 * Tabelle aus Runde 1–2.
 */
async function snapshotCurrent(snap: HnlSnapshot, official: OfficialHnlMatch[] | null, at: number): Promise<number> {
  const events = applyOfficialSchedule(snap.events, official);
  const byRound = new Map<number, TsdbEvent[]>();
  for (const e of events) {
    const r = Number(e.intRound) || 0;
    byRound.set(r, [...(byRound.get(r) ?? []), e]);
  }
  try {
    return await resolveCurrentRound(snap.nextRound, (r) => byRound.get(r) ?? null, at);
  } catch {
    throw new Error("HNL snapshot: incomplete (later rounds missing)");
  }
}

async function fromSnapshot(snap: HnlSnapshot, official: OfficialHnlMatch[] | null): Promise<Sourced<HnlData>> {
  // Spielstatus zum Abrufzeitpunkt bewerten – sonst würden seither beendete Spiele
  // ohne Ergebnis fälschlich als "verschoben" erscheinen. "Stand" zeigt diesen Zeitpunkt.
  const at = Date.parse(snap.fetchedAt);
  const current = await snapshotCurrent(snap, official, at);
  return { data: buildHnl(snap.season, current, snap.events, at, official), fetchedAt: snap.fetchedAt };
}

/**
 * Spieltags-Nachschärfung: Spiele, die in den letzten 6 h angepfiffen wurden (oder
 * gleich beginnen) und in den Daten noch nicht beendet sind, werden alle 2 Min. direkt
 * bei TheSportsDB (eventsday) nachgeladen. Übernommen werden nur echte Quellwerte
 * (Status + Tore) desselben idEvent – nichts wird geschätzt.
 */
const HOT_BEFORE_MS = 15 * 60_000;
const HOT_AFTER_MS = 6 * 3600_000;
function hotDates(events: TsdbEvent[], now: number): string[] {
  const dates = new Set<string>();
  for (const e of events) {
    const k = kickoffOf(e);
    if (!k) continue;
    const t = Date.parse(k);
    if (t - HOT_BEFORE_MS > now || now - t > HOT_AFTER_MS) continue;
    if (FINISHED.has((e.strStatus ?? "").toUpperCase()) && num(e.intHomeScore) != null) continue;
    dates.add(k.slice(0, 10));
  }
  return [...dates];
}

async function applyMatchday(
  events: TsdbEvent[],
  now: number
): Promise<{ events: TsdbEvent[]; fetchedAt: string | null }> {
  const dates = hotDates(events, now);
  if (!dates.length) return { events, fetchedAt: null };
  const days = await Promise.all(
    dates.map((d) =>
      cachedSource(["hnl", "day", d], 120, async () => {
        const json = await fetchJson<{ events?: TsdbEvent[] | null }>(
          `${TSDB}/eventsday.php?d=${d}&l=${HNL_LEAGUE_ID}`
        );
        return json.events ?? [];
      })
    )
  );
  const fresh = new Map<string, TsdbEvent>();
  let fetchedAt: string | null = null;
  for (const d of days) {
    if (!d) continue;
    if (!fetchedAt || d.fetchedAt < fetchedAt) fetchedAt = d.fetchedAt;
    for (const e of d.data) if (e?.idEvent) fresh.set(e.idEvent, e);
  }
  if (!fresh.size) return { events, fetchedAt: null };
  return {
    fetchedAt,
    events: events.map((e) => {
      const f = fresh.get(e.idEvent);
      if (!f) return e;
      return {
        ...e,
        strStatus: f.strStatus ?? e.strStatus,
        strPostponed: f.strPostponed ?? e.strPostponed,
        intHomeScore: f.intHomeScore ?? e.intHomeScore,
        intAwayScore: f.intAwayScore ?? e.intAwayScore,
      };
    }),
  };
}

async function snapshotWithMatchday(
  snap: HnlSnapshot,
  official: OfficialHnlMatch[] | null,
  now: number
): Promise<Sourced<HnlData>> {
  const md = await applyMatchday(snap.events, now);
  if (!md.fetchedAt) return fromSnapshot(snap, official);
  const current = await snapshotCurrent({ ...snap, events: md.events }, official, now);
  return {
    data: buildHnl(snap.season, current, md.events, now, official, Date.parse(snap.fetchedAt)),
    fetchedAt: md.fetchedAt,
  };
}

/** HNL-Daten für die Seite; `null` = derzeit keine Daten. */
export async function getHnl(now = Date.now()): Promise<Sourced<HnlData> | null> {
  const [snap, official] = await Promise.all([getSnapshot(), getOfficialSchedule()]);
  const age = snap ? now - Date.parse(snap.fetchedAt) : Infinity;
  try {
    if (snap && age <= SNAPSHOT_FRESH_MS) return await snapshotWithMatchday(snap, official, now);
  } catch (err) {
    console.error("[data] hnl snapshot unusable:", err instanceof Error ? err.message : err);
  }
  let direct: Sourced<HnlData> | null = null;
  try {
    direct = await loadHnl(now, official);
  } catch (err) {
    console.error("[data] hnl failed:", err instanceof Error ? err.message : err);
  }
  // Der Direktabruf kann ein alter Cache-Stand sein: schlägt die Revalidierung bei
  // TheSportsDB fehl (aus Vercel oft 429/Timeout), liefert unstable_cache weiter den
  // letzten guten Stand – am 22.11. z. B. vom 21.11. 09:12, sodass Lokomotiva – Hajduk 1:2
  // und Rudeš – Varaždin 0:2 als "verschoben" standen, obwohl der Schnappschuss
  // (22.11. 04:31) beide Ergebnisse hatte. Daher immer den jüngeren Stand nehmen.
  const snapUsable = !!snap && age <= SNAPSHOT_MAX_AGE_MS;
  if (snap && snapUsable && (!direct || Date.parse(snap.fetchedAt) > Date.parse(direct.fetchedAt))) {
    try {
      return await snapshotWithMatchday(snap, official, now);
    } catch (err) {
      console.error("[data] hnl snapshot unusable:", err instanceof Error ? err.message : err);
    }
  }
  return direct;
}
