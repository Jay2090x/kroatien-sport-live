// Daten-Checks: Vatreni, LIVE-Leiste, HNL, Nations League, Demnächst.
import { fetchJson, fetchText, fold, fmtLocal, hmOf, sleep, tokens, ymdOf, parts } from "./core.mjs";
import {
  parseGamePage, parseHnlGames, parseHnlRound, parseHomeResults, parseNextMatch, parseStand, parseTables,
  parseUpcoming, parseVatreniPage, parseKickoffText,
} from "./parse.mjs";
import { espnSummary, tsdbHnlLive } from "./espn.mjs";

const LANGS = ["de", "hr"];
const homePath = (lang) => (lang === "de" ? "/" : "/hr");
const prefix = (lang) => (lang === "de" ? "" : "/hr");
const H = 3600e3;
const dd = (d) => ymdOf(d).split("-").reverse().join(".").slice(0, 6) + ymdOf(d).slice(2, 4); // dd.mm.yy

const stableLabel = (runs, f) => {
  const vals = runs.map((r) => JSON.stringify(f(r)));
  return { vals, same: new Set(vals.slice(1)).size <= 1, firstDiffers: vals.length > 1 && vals[0] !== vals[vals.length - 1] };
};

/* ------------------------------------------------------------------ */
export function checkNextMatch(ctx) {
  const S = "Vatreni · nächstes Spiel";
  const { R, espn, now } = ctx;
  if (!espn) return R.warn(S, "ESPN nicht erreichbar – Vergleich übersprungen", ctx.espnErr);
  const upcoming = espn.matches.filter((m) => m.state === "pre" && m.kickoff > now);
  const live = espn.matches.find((m) => m.state === "in");
  const exp = upcoming[0];
  if (!exp) return R.warn(S, "ESPN meldet kein kommendes Länderspiel", "Seite zeigt vermutlich nichts/Altes – von Hand prüfen");
  const stale = espn.matches.find((m) => m.state === "pre" && m.kickoff <= now && now - m.kickoff < 6 * H);
  if (stale) R.warn(S, `ESPN führt ${stale.home} – ${stale.away} (${fmtLocal(stale.kickoff)}) noch als „angesetzt“, Anpfiff liegt in der Vergangenheit`, "ESPN-Verzug möglich – von Hand prüfen");
  const sources = [...exp.src].join("+");
  for (const lang of LANGS) {
    const page = ctx.page(homePath(lang));
    const runs = page.runs.slice(1); // 1. Abruf = oft veralteter ISR-Stand
    const parsed = runs.map((r) => parseNextMatch(r.tokens, lang, now));
    if (parsed.some((p) => !p || !p.when)) {
      R.fail(S, `${lang.toUpperCase()}: „Nächstes Länderspiel“ nicht lesbar`, "Box fehlt oder Markup geändert");
      continue;
    }
    const key = (p) => `${p.homeAbbr}-${p.awayAbbr}@${p.when.date.toISOString()}`;
    const keys = parsed.map(key);
    const stable = new Set(keys).size === 1;
    const p = parsed[parsed.length - 1];
    const problems = [];
    if (!stable) problems.push(`instabil über ${keys.length} Abrufe: ${[...new Set(keys)].join(" | ")}`);
    if (Math.abs(p.when.date - exp.kickoff) > 60e3) problems.push(`Anstoß ${fmtLocal(p.when.date)} ≠ ESPN ${fmtLocal(exp.kickoff)}`);
    const croAbbrFirst = /^HRV$|^CRO$/.test(p.homeAbbr);
    if (croAbbrFirst !== exp.croHome) problems.push(`Heim/Gast vertauscht (Seite: ${p.home} – ${p.away}, ESPN: ${exp.home} – ${exp.away})`);
    if (lang === "de" && (p.home !== exp.home || p.away !== exp.away)) problems.push(`Namen ${p.home} – ${p.away} ≠ ESPN ${exp.home} – ${exp.away}`);
    const firstP = parseNextMatch(page.runs[0].tokens, lang, now);
    const note = firstP && firstP.when && key(firstP) !== key(p) ? " (1. Abruf war veraltet: ISR, bekannt)" : "";
    if (problems.length) R.fail(S, `${lang.toUpperCase()}: nächstes Spiel falsch`, problems.join("; "));
    else R.ok(S, `${lang.toUpperCase()}: ${p.home} – ${p.away}, ${fmtLocal(p.when.date)} = ESPN (${sources}), stabil in ${keys.length} Abrufen${note}`);
  }
  // /vatreni "Angesetzt": erstes Spiel muss ebenfalls passen
  for (const lang of LANGS) {
    const pg = ctx.page(`${prefix(lang)}/vatreni`);
    const v = parseVatreniPage(pg.last.tokens, lang);
    if (!v) { R.warn(S, `${lang.toUpperCase()} /vatreni nicht lesbar`); continue; }
    const first = v.scheduled[0];
    const nm = first && parseKickoffText(first.when ?? "", lang, now);
    if (!first) R.fail(S, `${lang.toUpperCase()} /vatreni: keine angesetzten Spiele, ESPN kennt ${exp.home} – ${exp.away}`);
    else if (!nm || Math.abs(nm.date - exp.kickoff) > 60e3) R.fail(S, `${lang.toUpperCase()} /vatreni: erstes angesetztes Spiel ${first.home} – ${first.away} ${first.when ?? ""} ≠ ESPN ${fmtLocal(exp.kickoff)}`);
    else R.ok(S, `${lang.toUpperCase()} /vatreni: erstes angesetztes Spiel stimmt (${first.date})`);
  }
  if (live) R.warn(S, `ESPN: ${live.home} – ${live.away} läuft gerade`, "Nächstes-Spiel-Vergleich gilt für das Spiel danach");
}

/* ------------------------------------------------------------------ */
export function checkResults(ctx) {
  const S = "Vatreni · Ergebnisse";
  const { R, espn, now } = ctx;
  if (!espn) return R.warn(S, "ESPN nicht erreichbar – Vergleich übersprungen", ctx.espnErr);
  const done = espn.matches.filter((m) => m.state === "post" && m.hs != null);
  const onlyBoard = done.filter((m) => m.src.size === 1 && m.src.has("scoreboard"));
  const fromFixtures = done.filter((m) => m.src.has("fixtures") && !m.src.has("results"));
  // 1) Startseite: letzte 5
  for (const lang of LANGS) {
    const rows = parseHomeResults(ctx.page(homePath(lang)).last.tokens, lang);
    if (!rows?.length) { R.fail(S, `${lang.toUpperCase()} Startseite: „Letzte Ergebnisse“ leer/nicht lesbar`); continue; }
    const want = done.slice(-rows.length).reverse();
    const bad = [];
    rows.forEach((r, i) => {
      const w = want[i];
      if (!w) return;
      const same = r.date === dd(w.kickoff) && r.hs === w.hs && r.as === w.as && (lang !== "de" || (r.home === w.home && r.away === w.away));
      if (!same) bad.push(`#${i + 1} Seite ${r.date} ${r.home} ${r.hs}:${r.as} ${r.away} ≠ ESPN ${dd(w.kickoff)} ${w.home} ${w.hs}:${w.as} ${w.away}`);
    });
    if (bad.length) R.fail(S, `${lang.toUpperCase()} Startseite: letzte Ergebnisse weichen von ESPN ab`, bad.join("\n"));
    else R.ok(S, `${lang.toUpperCase()} Startseite: letzte ${rows.length} Ergebnisse = ESPN (neuestes ${rows[0].date} ${rows[0].home} ${rows[0].hs}:${rows[0].as} ${rows[0].away})`);
  }
  // 2) /vatreni: komplett
  const pageRows = {};
  for (const lang of LANGS) {
    const v = parseVatreniPage(ctx.page(`${prefix(lang)}/vatreni`).last.tokens, lang);
    pageRows[lang] = v;
    if (!v?.results.length) { R.fail(S, `${lang.toUpperCase()} /vatreni: keine Ergebnisse lesbar`); continue; }
    const oldest = v.results[v.results.length - 1].date; // dd.mm.yy
    const [d0, m0, y0] = oldest.split(".").map(Number);
    const from = new Date(Date.UTC(2000 + y0, m0 - 1, d0) - 86400e3);
    const exp = done.filter((m) => m.kickoff >= from);
    const have = new Map(v.results.map((r) => [`${r.date}|${r.hs}:${r.as}`, r]));
    const missing = exp.filter((m) => !have.has(`${dd(m.kickoff)}|${m.hs}:${m.as}`));
    const expKeys = new Set(exp.map((m) => `${dd(m.kickoff)}|${m.hs}:${m.as}`));
    const extra = v.results.filter((r) => !expKeys.has(`${r.date}|${r.hs}:${r.as}`));
    const nameBad = lang === "de" ? v.results.filter((r) => { const m = exp.find((x) => dd(x.kickoff) === r.date); return m && (m.home !== r.home || m.away !== r.away); }) : [];
    const msg = [];
    if (missing.length) msg.push("fehlt auf Seite: " + missing.map((m) => `${dd(m.kickoff)} ${m.home} ${m.hs}:${m.as} ${m.away}${m.src.has("results") ? "" : " [nur " + [...m.src].join("/") + "]"}`).join("; "));
    if (extra.length) msg.push("nicht bei ESPN / anderer Stand: " + extra.map((r) => `${r.date} ${r.home} ${r.hs}:${r.as} ${r.away}`).join("; "));
    if (nameBad.length) msg.push("Paarung vertauscht: " + nameBad.map((r) => `${r.date} ${r.home}–${r.away}`).join("; "));
    if (msg.length) R.fail(S, `${lang.toUpperCase()} /vatreni: Ergebnisliste ≠ ESPN`, msg.join("\n"));
    else R.ok(S, `${lang.toUpperCase()} /vatreni: alle ${v.results.length} Ergebnisse seit ${oldest} = ESPN`);
  }
  if (pageRows.de && pageRows.hr) {
    const a = pageRows.de.results.map((r) => `${r.date}|${r.hs}:${r.as}`).join(",");
    const b = pageRows.hr.results.map((r) => `${r.date}|${r.hs}:${r.as}`).join(",");
    if (a !== b) R.fail(S, "DE und HR /vatreni zeigen unterschiedliche Ergebnisse", `DE ${a}\nHR ${b}`);
    else R.ok(S, "DE und HR /vatreni: identische Ergebnisliste");
  }
  R.ok(S, `ESPN-Fallback: ${onlyBoard.length} Ergebnis(se) nur über das Scoreboard, ${fromFixtures.length} nur über Fixtures – alle auf der Seite geprüft`,
    onlyBoard.length ? onlyBoard.map((m) => `${dd(m.kickoff)} ${m.home} ${m.hs}:${m.as} ${m.away}`).join("; ") : "");
  // 3) frisch beendetes Spiel (letzte 36 h) muss auf der Seite stehen
  const recent = done.filter((m) => now - m.kickoff < 36 * H && now - m.kickoff > 0);
  for (const m of recent) {
    const seen = LANGS.every((l) => pageRows[l]?.results.some((r) => r.date === dd(m.kickoff) && r.hs === m.hs && r.as === m.as));
    if (!seen) R.fail(S, `Frisches Ergebnis fehlt: ${m.home} ${m.hs}:${m.as} ${m.away} (${fmtLocal(m.kickoff)})`, "ESPN meldet Endstand, Seite nicht (DE und/oder HR)");
  }
}

/* ------------------------------------------------------------------ */
export async function checkSpielSeiten(ctx) {
  const S = "Vatreni · Spielseiten";
  const { R, espn, base, now } = ctx;
  if (!espn) return;
  const done = espn.matches.filter((m) => m.state === "post" && m.hs != null);
  const next = espn.matches.find((m) => m.state === "pre" && m.kickoff > now);
  const cands = [done[done.length - 1], next].filter(Boolean);
  for (const m of cands) {
    if (!m.slug) continue;
    const path = `/spiel/${m.slug}/${m.id}`;
    const r = await fetchText(base + path);
    if (!r.ok) { R.fail(S, `${path} nicht abrufbar (HTTP ${r.status})`); continue; }
    const tk = tokens(r.text);
    const g = parseGamePage(tk);
    if (!g && m.state === "pre") {
      if (tk.some((x) => /^(?:LIVE|UŽIVO)\b/u.test(x))) R.fail(S, `${path}: zeigt LIVE, obwohl ${m.home} – ${m.away} erst ${fmtLocal(m.kickoff)} beginnt`);
      else R.ok(S, `${m.home} – ${m.away}: Spielseite ohne LIVE-Hinweis (Anpfiff ${fmtLocal(m.kickoff)})`);
      continue;
    }
    if (!g) { R.warn(S, `${path}: Kopfzeile nicht lesbar`); continue; }
    if (m.state === "post") {
      if (g.hs !== m.hs || g.as !== m.as) R.fail(S, `${path}: Endstand ${g.hs}:${g.as} ≠ ESPN ${m.hs}:${m.as}`);
      else if (g.isLive) R.fail(S, `${path}: zeigt LIVE, obwohl das Spiel beendet ist`);
      else R.ok(S, `${m.home} ${m.hs}:${m.as} ${m.away}: Spielseite = ESPN, kein LIVE-Hinweis`);
    } else if (g.isLive) R.fail(S, `${path}: zeigt LIVE, obwohl ${m.home} – ${m.away} erst ${fmtLocal(m.kickoff)} beginnt`);
    else R.ok(S, `${m.home} – ${m.away}: Spielseite ohne LIVE-Hinweis (Anpfiff ${fmtLocal(m.kickoff)})`);
  }
}

/* ------------------------------------------------------------------ */
const minuteNum = (m) => { const x = m?.match(/(\d+)(?:\+(\d+))?/); return x ? Number(x[1]) + Number(x[2] ?? 0) : null; };

export async function checkLiveBar(ctx) {
  const S = "LIVE-Leiste";
  const { R, base, espn, now } = ctx;
  const apis = {};
  for (const lang of LANGS) {
    const runs = [];
    for (let i = 0; i < 3; i++) {
      const b = Math.floor(Date.now() / 15000) + i; // eigener Zeit-Bucket pro Abruf = CDN-Cache-Bust
      const r = await fetchText(`${base}/api/live-bar?lang=${lang}&b=${b}&vb=${Math.random().toString(36).slice(2)}`);
      try { runs.push(JSON.parse(r.text)); } catch { R.fail(S, `${lang.toUpperCase()} /api/live-bar: keine gültige Antwort (HTTP ${r.status})`); return; }
      if (i < 2) await sleep(1500);
    }
    apis[lang] = runs;
  }
  const last = { de: apis.de.at(-1), hr: apis.hr.at(-1) };
  const items = last.de.items;
  // Stabilität (nur über ID-Menge, Minuten laufen weiter)
  for (const lang of LANGS) {
    const sets = apis[lang].map((j) => j.items.map((i) => i.id).sort().join(","));
    if (new Set(sets).size > 1) R.warn(S, `${lang.toUpperCase()}: Menge der Live-Spiele wechselte innerhalb von ~3 s`, sets.join(" → ") + " (Spielende/Anpfiff möglich)");
  }
  const ids = (j) => j.items.map((i) => `${i.id}:${i.homeScore}-${i.awayScore}`).sort().join(",");
  if (ids(last.de) !== ids(last.hr)) R.warn(S, "DE und HR zeigen unterschiedliche Live-Spiele/Stände", `DE ${ids(last.de) || "–"} | HR ${ids(last.hr) || "–"} (Cache 15 s: erneut prüfen)`);
  const age = (Date.now() - Date.parse(last.de.fetchedAt)) / 1000;
  if (items.length && age > 90) R.fail(S, `Live-Daten ${Math.round(age)} s alt`, "Quelle hängt oder Cache veraltet");

  if (!items.length) {
    // neutral – stimmt das auch laut Quellen?
    const problems = [];
    const live = espn?.matches.filter((m) => m.state === "in") ?? [];
    for (const m of live) problems.push(`ESPN: ${m.home} ${m.hs}:${m.as} ${m.away} läuft`);
    try {
      for (const e of await tsdbHnlLive()) if (/^(1H|2H|HT|ET|P|LIVE)/i.test(e.strStatus ?? "")) problems.push(`TheSportsDB: ${e.strHomeTeam} ${e.intHomeScore}:${e.intAwayScore} ${e.strAwayTeam} (${e.strStatus} ${e.strProgress})`);
    } catch (e) { R.warn(S, "TheSportsDB-Livescore nicht erreichbar", e.message); }
    if (problems.length) R.fail(S, "Leiste neutral, obwohl eine Quelle ein Live-Spiel meldet", problems.join("\n"));
    else R.ok(S, "nichts live: Leiste neutral (items=[]); ESPN-Länderspiele und HNL-Livescore melden ebenfalls nichts", last.de.next ? `nächstes Spiel in der Leiste: ${last.de.next.home} – ${last.de.next.away}, ${last.de.next.text}` : "keine „Nächstes Spiel“-Zeile");
    if (last.de.next) {
      const nm = parseKickoffText(last.de.next.text, "de", now);
      if (nm && nm.date < now - 3 * H) R.fail(S, `„Nächstes Spiel“ in der Leiste liegt in der Vergangenheit: ${last.de.next.text}`);
      const cro = espn?.matches.find((m) => m.state === "pre" && m.kickoff > now);
      if (nm && cro && cro.kickoff < nm.date - 60e3) R.fail(S, `„Nächstes Spiel“ der Leiste (${last.de.next.home} – ${last.de.next.away}, ${last.de.next.text}) ist später als das Länderspiel ${cro.home} – ${cro.away} (${fmtLocal(cro.kickoff)})`);
    }
    return;
  }
  // Live-Spiele: jedes gegen Spielseite und ESPN prüfen
  for (const it of items) {
    const label = `${it.home} ${it.homeScore}:${it.awayScore} ${it.away} (${it.competition}${it.halftime ? ", Halbzeit" : it.minute ? ", " + it.minute : ""})`;
    const problems = [], notes = [];
    for (const lang of LANGS) {
      const hrIt = last[lang].items.find((x) => x.id === it.id);
      const href = (lang === "de" ? "" : "/hr") + it.href.replace(/^\/hr/, "");
      const r = await fetchText(base + href);
      const g = r.ok ? parseGamePage(tokens(r.text)) : null;
      const barNow = (await (async () => { try { return JSON.parse((await fetchText(`${base}/api/live-bar?lang=${lang}&b=${Math.floor(Date.now() / 15000)}&vb=${Math.random().toString(36).slice(2)}`)).text).items.find((x) => x.id === it.id) ?? hrIt; } catch { return hrIt; } })());
      if (!g) { problems.push(`${lang.toUpperCase()} ${href}: Spielseite nicht lesbar (HTTP ${r.status})`); continue; }
      if (!barNow) { notes.push(`${lang.toUpperCase()}: Spiel inzwischen nicht mehr in der Leiste (Abpfiff?)`); continue; }
      if (!g.isLive) { problems.push(`${lang.toUpperCase()}: Leiste meldet LIVE, Spielseite nicht`); continue; }
      if (g.hs !== barNow.homeScore || g.as !== barNow.awayScore) problems.push(`${lang.toUpperCase()}: Stand Leiste ${barNow.homeScore}:${barNow.awayScore} ≠ Spielseite ${g.hs}:${g.as}`);
      if (barNow.halftime !== g.halftime) problems.push(`${lang.toUpperCase()}: Halbzeit Leiste=${barNow.halftime} ≠ Spielseite=${g.halftime}`);
      else if (!barNow.halftime) {
        const a = minuteNum(barNow.minute), b = minuteNum(g.minute);
        if (a != null && b != null && Math.abs(a - b) > 2) problems.push(`${lang.toUpperCase()}: Minute Leiste ${barNow.minute} ≠ Spielseite ${g.minute}`);
        else if ((a == null) !== (b == null)) notes.push(`${lang.toUpperCase()}: Minute nur auf einer Seite (Leiste ${barNow.minute ?? "–"}, Spielseite ${g.minute ?? "–"})`);
      }
    }
    // unabhängige Quelle
    const m = it.id.match(/^(.+)-(\d{5,})$/);
    if (m && it.kind !== "nba" && it.kind !== "hnl") {
      try {
        const e = await espnSummary(m[1], m[2]);
        if (e.state !== "in") problems.push(`ESPN sagt Status ${e.status} (nicht live) – Leiste zeigt noch LIVE`);
        else {
          if (e.hs !== it.homeScore || e.as !== it.awayScore) {
            // 15-s-Cache: Stand-Unterschied nur dann Fehler, wenn er nach erneutem Abruf bleibt
            await sleep(16000);
            const again = JSON.parse((await fetchText(`${base}/api/live-bar?lang=de&b=${Math.floor(Date.now() / 15000)}&vb=${Math.random().toString(36).slice(2)}`)).text).items.find((x) => x.id === it.id);
            const e2 = await espnSummary(m[1], m[2]);
            if (again && (e2.hs !== again.homeScore || e2.as !== again.awayScore)) problems.push(`Stand Leiste ${again.homeScore}:${again.awayScore} ≠ ESPN ${e2.hs}:${e2.as} (auch nach 16 s)`);
          }
          const a = minuteNum(it.minute), b = minuteNum(e.clock);
          if (a != null && b != null && Math.abs(a - b) > 3) problems.push(`Minute Leiste ${it.minute} ≠ ESPN ${e.clock}`);
        }
      } catch (e) { notes.push(`ESPN-Spielbericht nicht abrufbar: ${e.message}`); }
    } else notes.push("keine ESPN-Gegenprobe für diesen Typ");
    if (problems.length) R.fail(S, `Live-Spiel ${label}`, problems.join("\n"));
    else R.ok(S, `Live-Spiel ${label}: Stand und Minute = Spielseite (DE+HR)${m ? " und ESPN" : ""}`, notes.join("; "));
  }
}

/* ------------------------------------------------------------------ */
const same = (a, b) => a === b;
export function checkHnl(ctx) {
  const S = "HNL-Tabelle";
  const { R, now } = ctx;
  const tabs = {};
  for (const lang of LANGS) {
    const pg = ctx.page(homePath(lang));
    const t = pg.last.tokens;
    const tb = parseTables(t);
    tabs[lang] = { ...tb, t, round: parseHnlRound(t) };
    const rows = tb.hnl?.rows ?? [];
    if (rows.length !== 10) { R.fail(S, `${lang.toUpperCase()}: Tabelle nicht lesbar oder unvollständig (${rows.length} Zeilen statt 10)`); continue; }
    const probs = [];
    for (const r of rows) {
      if (r.w + r.d + r.l !== r.p) probs.push(`${r.team}: S+U+N=${r.w + r.d + r.l} ≠ Sp ${r.p}`);
      if (r.pts !== 3 * r.w + r.d) probs.push(`${r.team}: Pkt ${r.pts} ≠ 3·${r.w}+${r.d}=${3 * r.w + r.d}`);
      if (r.gf - r.ga !== r.diff) probs.push(`${r.team}: Diff ${r.diff} ≠ ${r.gf}-${r.ga}`);
    }
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
    if (sum("w") !== sum("l")) probs.push(`Σ Siege ${sum("w")} ≠ Σ Niederlagen ${sum("l")}`);
    if (sum("gf") !== sum("ga")) probs.push(`Σ Tore ${sum("gf")} ≠ Σ Gegentore ${sum("ga")}`);
    if (sum("p") % 2) probs.push(`Σ Spiele ${sum("p")} ungerade`);
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      if (a.pts < b.pts || (a.pts === b.pts && a.diff < b.diff)) probs.push(`Reihenfolge: ${a.team} (${a.pts}/${a.diff}) vor ${b.team} (${b.pts}/${b.diff})`);
    }
    const round = tabs[lang].round;
    const maxP = Math.max(...rows.map((r) => r.p)), minP = Math.min(...rows.map((r) => r.p));
    const postponed = (t.join("|").match(/\|(?:Verschoben|Odgođeno):/) ?? []).length > 0;
    if (round != null) {
      if (maxP > round) probs.push(`Max. Spiele ${maxP} > aktuelle Runde ${round}`);
      const sorted = rows.map((r) => r.p).sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      if (median < round - 2) probs.push(`Median der Spiele ${median} bei Runde ${round}: Tabelle hinkt hinterher (Fehlerbild „nur Runde 1–2“)`);
      else if (minP < round - 2 && !postponed) probs.push(`Ein Team hat nur ${minP} Spiele bei Runde ${round}, ohne Hinweis „verschoben“`);
    } else probs.push("aktuelle Runde nicht ermittelbar");
    const stale = parseStand(t, lang, now);
    const newest = stale.length ? Math.max(...stale) : 0;
    if (probs.length) R.fail(S, `${lang.toUpperCase()}: Tabelle unplausibel`, probs.join("\n"));
    else R.ok(S, `${lang.toUpperCase()}: Tabelle intern stimmig (Runde ${round}, Spiele ${minP}–${maxP}, Pkt = 3S+U, Σ Tore/Siege ausgeglichen)${newest ? `, Stand ${fmtLocal(new Date(newest))}` : ""}`);
  }
  if (tabs.de.hnl?.rows.length === 10 && tabs.hr.hnl?.rows.length === 10) {
    const k = (tb) => tb.hnl.rows.map((r) => [r.abbr, r.p, r.w, r.d, r.l, r.gf, r.ga, r.pts].join("-")).join(",");
    if (k(tabs.de) !== k(tabs.hr)) R.fail(S, "DE und HR zeigen unterschiedliche Tabellen", `DE ${k(tabs.de)}\nHR ${k(tabs.hr)}`);
    else R.ok(S, "DE und HR: identische Tabelle");
    if (tabs.de.round !== tabs.hr.round) R.fail(S, `Runde DE ${tabs.de.round} ≠ HR ${tabs.hr.round}`);
  }
  ctx.hnlSite = tabs.de.hnl?.rows ?? [];
}

const FOLD_TEAM = (s) => fold(s).replace(/\b(hnk|nk|gnk|koprivnica|zagreb)\b/g, "").replace(/\s+/g, " ").trim();
export async function checkHnlVerify(ctx) {
  const S = "HNL-Tabelle · Gegenprobe (verify:hnl)";
  const { R } = ctx;
  if (!ctx.hnlVerify) return R.warn(S, "übersprungen (--skip-hnl)", "dauert ca. 2 Min. wegen Rate-Limit von TheSportsDB");
  const r = await ctx.hnlVerify;
  if (r.error) return R.warn(S, "verify:hnl nicht ausführbar", r.error);
  const lines = r.out.split("\n");
  const rows = [];
  for (const l of lines) {
    const m = l.match(/^\s*(\d+)\s+(.+?)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+):(\d+)\s+(\d+)\s+\|\s+(.+?)\s+(\d+)-(\d+)-(\d+)\s+(\d+):(\d+)\s+(✓|✗)/);
    if (m) rows.push({ rank: +m[1], team: m[2], p: +m[3], w: +m[4], d: +m[5], l: +m[6], gf: +m[7], ga: +m[8], pts: +m[9], wpOk: m[16] === "✓" });
  }
  const summary = lines.filter((l) => /^(OK|ABWEICHUNG|Saison|Verschoben)/.test(l)).join(" | ");
  if (rows.length !== 10) return R.warn(S, `Ausgabe von verify:hnl nicht lesbar (exit ${r.code})`, r.out.split("\n").slice(-4).join(" / "));
  // Seite ↔ TSDB-Berechnung
  const site = ctx.hnlSite;
  const probs = [];
  for (const v of rows) {
    const s = site.find((x) => { const a = FOLD_TEAM(x.team), b = FOLD_TEAM(v.team); return a && b && (a.includes(b) || b.includes(a)); });
    if (!s) { probs.push(`${v.team}: nicht auf der Seite`); continue; }
    if (s.p !== v.p || s.w !== v.w || s.d !== v.d || s.l !== v.l || s.gf !== v.gf || s.ga !== v.ga || s.pts !== v.pts)
      probs.push(`${s.team}: Seite ${s.p}/${s.w}-${s.d}-${s.l} ${s.gf}:${s.ga} ${s.pts} Pkt ≠ TheSportsDB ${v.p}/${v.w}-${v.d}-${v.l} ${v.gf}:${v.ga} ${v.pts} Pkt`);
  }
  if (probs.length) R.fail(S, "Tabelle der Seite weicht von der frisch aus TheSportsDB berechneten ab", probs.join("\n"));
  else R.ok(S, "Tabelle der Seite = frisch aus TheSportsDB berechnete Tabelle (alle 10 Teams, Sp/S/U/N/Tore/Pkt)");
  const wpBad = rows.filter((v) => !v.wpOk);
  if (wpBad.length || r.code !== 0) R.warn(S, `Wikipedia-Abgleich: ${wpBad.length} Abweichung(en) (${wpBad.map((v) => v.team).join(", ") || "exit " + r.code})`, `Wikipedia hinkt oft nach Spieltagen hinterher – von Hand prüfen. ${summary}`);
  else R.ok(S, "Wikipedia-Tabelle (en) stimmt mit TheSportsDB-Berechnung überein", summary);
}

/* ------------------------------------------------------------------ */
export function checkHnlGames(ctx) {
  const S = "HNL · Spiele & Ergebnisse";
  const { R, now } = ctx;
  const byKey = new Map(); // "DIN-OSI" → {src: score}
  const put = (k, src, sc) => { if (!byKey.has(k)) byKey.set(k, {}); byKey.get(k)[src] = sc; };
  for (const lang of LANGS) {
    const t = ctx.page(homePath(lang)).last.tokens;
    const tb = parseTables(t);
    const games = parseHnlGames(t, lang, tb.hnl?.end ?? 0);
    const probs = [];
    for (const g of games) {
      if (g.hs == null && g.date < now - 3 * H) probs.push(`${g.home} – ${g.away} (${fmtLocal(g.date)}) ohne Ergebnis, Anpfiff > 3 h her`);
      if (g.hs != null && g.date > now + 10 * 60e3) probs.push(`${g.home} ${g.hs}:${g.as} ${g.away} hat Ergebnis, Anpfiff erst ${fmtLocal(g.date)}`);
      if (g.hs != null) put(`${g.homeAbbr}-${g.awayAbbr}`, `${lang.toUpperCase()} Start`, `${g.hs}:${g.as}`);
    }
    // Feed-Ergebnisse
    for (let k = 0; k < t.length - 4; k++) {
      if (/^⚽ SuperSport HNL ·/.test(t[k]) && /^\d+:\d+$/.test(t[k + 3])) put(`${t[k + 1]}-${t[k + 4]}`, `${lang.toUpperCase()} Feed`, t[k + 3]);
    }
    const sp = ctx.page(`${prefix(lang)}/sport`).last.tokens;
    for (let k = 5; k < sp.length - 1; k++) {
      if (/^SuperSport HNL ·/.test(sp[k]) && /^\d+:\d+$/.test(sp[k + 1])) put(`${sp[k - 5]}-${sp[k - 2]}`, `${lang.toUpperCase()} /sport`, sp[k + 1]);
    }
    if (probs.length) R.fail(S, `${lang.toUpperCase()}: Spielliste widersprüchlich`, probs.join("\n"));
    else R.ok(S, `${lang.toUpperCase()}: ${games.length} Spiele der Runde, keine Ergebnisse ohne Anpfiff / Anpfiffe ohne Ergebnis`);
  }
  const bad = [...byKey].filter(([, v]) => new Set(Object.values(v)).size > 1);
  if (bad.length) R.fail(S, "Ergebnis auf verschiedenen Seiten unterschiedlich", bad.map(([k, v]) => `${k}: ${Object.entries(v).map(([s, x]) => `${s} ${x}`).join(", ")}`).join("\n"));
  else R.ok(S, `Ergebnisse konsistent über Startseite/Feed/Sport (${byKey.size} Paarungen, DE+HR)`);
}

/* ------------------------------------------------------------------ */
export function checkNations(ctx) {
  const S = "Nations League";
  const { R, nl, espn } = ctx;
  if (!nl) return R.warn(S, "ESPN-Tabelle nicht verfügbar – übersprungen", ctx.nlErr);
  for (const lang of LANGS) {
    const tb = parseTables(ctx.page(homePath(lang)).last.tokens).nl;
    const rows = tb?.rows ?? [];
    if (!rows.length) { R.fail(S, `${lang.toUpperCase()}: Tabelle fehlt/nicht lesbar, ESPN hat ${nl.rows.length} Zeilen`); continue; }
    const probs = [];
    if (rows.length !== nl.rows.length) probs.push(`${rows.length} Zeilen statt ${nl.rows.length}`);
    nl.rows.forEach((e, i) => {
      const s = rows[i];
      if (!s) return;
      const diff = [];
      if (s.p !== e.p) diff.push(`Sp ${s.p}≠${e.p}`);
      if (s.gf !== e.gf || s.ga !== e.ga) diff.push(`Tore ${s.gf}:${s.ga}≠${e.gf}:${e.ga}`);
      if (s.pts !== e.pts) diff.push(`Pkt ${s.pts}≠${e.pts}`);
      if (lang === "de" && s.team !== e.team) diff.push(`Name ${s.team}≠${e.team} (Platz ${i + 1})`);
      if (diff.length) probs.push(`Platz ${i + 1} ${e.team}: ${diff.join(", ")}`);
    });
    // Spiele der Kroaten in der Tabelle = Spiele laut ESPN in diesem Wettbewerb dieser Saison
    const cro = rows.find((r) => /^HRV$|^CRO$/.test(r.abbr));
    if (cro && espn) {
      const season = espn.matches.filter((m) => m.slug === "uefa.nations" && m.state === "post" && Date.now() - m.kickoff < 120 * 86400e3);
      if (season.length !== cro.p) probs.push(`Kroatien Sp ${cro.p}, ESPN-Spiele (Nations League, 120 Tage) ${season.length}`);
    }
    if (probs.length) R.fail(S, `${lang.toUpperCase()}: Tabelle ≠ ESPN`, probs.join("\n"));
    else R.ok(S, `${lang.toUpperCase()}: ${tb.title} = ESPN (${rows.map((r) => `${r.abbr} ${r.pts}`).join(", ")})`);
  }
}

/* ------------------------------------------------------------------ */
export function checkUpcoming(ctx) {
  const S = "Demnächst / Termine";
  const { R, now } = ctx;
  const today = ymdOf(now);
  const pages = [["/", "de"], ["/sport", "de"], ["/hr", "hr"], ["/hr/sport", "hr"]];
  for (const [path, lang] of pages) {
    const items = parseUpcoming(ctx.page(path).last.tokens, lang, now);
    if (!items) { R.warn(S, `${path}: Abschnitt „${lang === "de" ? "Demnächst" : "Uskoro"}“ nicht gefunden`); continue; }
    const past = items.filter((i) => ymdOf(i.start) < today);
    const todayPast = items.filter((i) => ymdOf(i.start) === today && i.time && i.start < now - 10 * 60e3);
    const hard = todayPast.filter((i) => i.start < now - 3 * H);
    const soft = todayPast.filter((i) => i.start >= now - 3 * H);
    const fmt = (i) => `${i.day} ${i.time ?? ""} ${i.desc}`.slice(0, 110);
    if (past.length || hard.length) R.fail(S, `${path}: Termine in der Vergangenheit unter „Demnächst“`, [...past, ...hard].map(fmt).join("\n"));
    else if (soft.length) R.warn(S, `${path}: Termin begann vor <3 h und steht noch unter „Demnächst“`, soft.map(fmt).join("\n") + "\n(ok nur, wenn das Spiel gerade läuft)");
    else R.ok(S, `${path}: ${items.length} Termine, keiner in der Vergangenheit${items[0] ? ` (erster: ${items[0].day} ${items[0].time ?? ""})` : ""}`);
    const sorted = items.every((x, i) => i === 0 || x.start >= items[i - 1].start - 12 * H);
    if (!sorted) R.warn(S, `${path}: Termine nicht chronologisch sortiert`);
  }
  for (const [path, lang] of [["/kalender", "de"], ["/hr/kalender", "hr"]]) {
    const t = ctx.page(path).last.tokens;
    const heads = t.map((x, k) => (/^(Nächste Termine|Sljedeći termini)/.test(x) ? k : -1)).filter((k) => k >= 0);
    const dates = [];
    // Beide Listen (Vatreni + Europacup) prüfen, je bis zur nächsten Überschrift bzw. 40 Tokens
    for (const i of heads) {
      for (const x of t.slice(i + 1, i + 40)) {
        if (/^(So geht|Kako to funkcionira|Nächste Termine|Sljedeći termini)/.test(x)) break;
        const p = parseKickoffText(x, lang, now);
        if (p) dates.push({ txt: x, d: p.date });
      }
    }
    const i = heads.length ? heads[0] : -1;
    const past = dates.filter((x) => x.d < now - 2 * H);
    if (i < 0) R.warn(S, `${path}: „Nächste Termine“ nicht gefunden`);
    else if (past.length) R.fail(S, `${path}: vergangene Termine unter „Nächste Termine“`, past.map((x) => x.txt).join("\n"));
    else R.ok(S, `${path}: ${dates.length} Termine, alle in der Zukunft`);
  }
}

/* ------------------------------------------------------------------ */
/** Handball/Basketball-Länderspiele sind kuratiert (sport-meta.ts) – ein beendetes Spiel braucht dort einen Endstand. */
export function checkCurated(ctx) {
  const S = "Sport · kuratierte Spiele";
  const { R, now, repoText } = ctx;
  if (!repoText?.sportMeta) return R.warn(S, "sport-meta.ts nicht lesbar – übersprungen");
  const txt = repoText.sportMeta;
  const games = [];
  for (const m of txt.matchAll(/\{\s*start:\s*"([^"]+)",\s*home:\s*"([^"]+)",\s*away:\s*"([^"]+)"([^}]*)\}/g)) {
    games.push({ start: new Date(m[1]), home: m[2], away: m[3], score: m[4].match(/score:\s*"([^"]+)"/)?.[1] ?? null });
  }
  const finished = games.filter((g) => g.start < now - 3 * H && now - g.start < 14 * 86400e3);
  const noScore = finished.filter((g) => !g.score);
  const missing = noScore;
  if (missing.length) {
    R.warn(S, `${missing.length} kuratiertes Spiel(e) beendet, aber ohne Endstand auf der Seite`,
      missing.map((g) => `${g.home} – ${g.away} (${fmtLocal(g.start)}): Ergebnis fehlt unter „Ergebnisse“ – Endstand beim Veranstalter (EHF/IHF) nachschlagen und in src/lib/sport-meta.ts als score eintragen`).join("\n"));
  } else R.ok(S, `${finished.length} kuratierte Spiele der letzten 14 Tage haben einen Endstand`);
}
