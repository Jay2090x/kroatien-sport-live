#!/usr/bin/env node
/**
 * verify:all – prüft die LIVE-Seite (DE und HR) automatisch und druckt einen Bericht mit OK / WARN / FAIL.
 *
 *   npm run verify:all                      # https://kroatien-sport-live.vercel.app
 *   npm run verify:all -- --url https://… # andere Adresse (auch VERIFY_URL=…)
 *   npm run verify:all -- --skip-hnl        # ohne die ~2 Min. lange verify:hnl-Gegenprobe
 *   npm run verify:all -- --json            # zusätzlich maschinenlesbare Zeile am Ende
 *
 * Quellen (alle kostenlos, ohne Konto): ESPN, TheSportsDB, Wikipedia (über verify:hnl).
 * Exit-Code: 1 bei mindestens einem FAIL, sonst 0 (WARN = von Hand ansehen).
 *
 * Veraltete ISR-Seiten: der erste Abruf einer Seite liefert oft den alten Stand und stößt nur die Neuberechnung an.
 * Darum wird jede Seite zweimal bis viermal abgerufen (Startseiten viermal, im Abstand von einigen Sekunden);
 * geprüft wird immer der letzte Abruf, der erste dient nur als Hinweis „war veraltet“. Query-Parameter helfen bei ISR
 * nicht, die API-Abrufe bekommen dagegen eigene Cache-Buster.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { Report, fetchText, loadCountryDe, pMap, sleep, tokens, fmtLocal } from "./verify/core.mjs";
import { loadEspnMatches, loadNlGroup } from "./verify/espn.mjs";
import * as D from "./verify/checks-data.mjs";
import * as W from "./verify/checks-site.mjs";

const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? (argv[i + 1]?.startsWith("--") || argv[i + 1] == null ? true : argv[i + 1]) : def; };
const BASE = String(opt("url", process.env.VERIFY_URL || "https://kroatien-sport-live.vercel.app")).replace(/\/+$/, "");
const SKIP_HNL = argv.includes("--skip-hnl");
const AS_JSON = argv.includes("--json");
const ROOT = new URL("../", import.meta.url);
const R = new Report();
const started = Date.now();
const now = new Date();

const MAIN = ["/", "/vatreni", "/sport", "/kalender", "/spieler", "/legionaere", "/live", "/em-2028", "/frauen", "/u21", "/talente", "/bilanz", "/quiz", "/kroatien-in-zahlen", "/vatreni-momente", "/kroatien-innovativ", "/kroatien-kultur", "/bildnachweise"];
const hr = (p) => (p === "/" ? "/hr" : `/hr${p}`);
const PATHS = [...MAIN, ...MAIN.map(hr)];
const KEY = new Set(["/", "/hr", "/vatreni", "/hr/vatreni", "/sport", "/hr/sport", "/kalender", "/hr/kalender"]);

function log(...a) { console.error(...a); }

/* ---------- Seiten abrufen: Warm-up + Wiederholungen ---------- */
const pages = new Map();
async function grab(path) {
  const t0 = Date.now();
  const r = await fetchText(BASE + path, { retries: 1 });
  return { html: r.text, tokens: r.ok ? tokens(r.text) : [], status: r.status, error: r.error, ms: Date.now() - t0, age: r.headers.get("age"), cache: r.headers.get("x-vercel-cache") };
}
async function loadPages() {
  for (const p of PATHS) pages.set(p, { runs: [] });
  log(`Seiten abrufen: ${PATHS.length} Seiten, Warm-up …`);
  await pMap(PATHS, 6, async (p) => pages.get(p).runs.push(await grab(p)));
  await sleep(7000); // Neuberechnung (ISR) abwarten
  await pMap(PATHS, 6, async (p) => pages.get(p).runs.push(await grab(p)));
  const key = PATHS.filter((p) => KEY.has(p));
  for (let i = 0; i < 2; i++) {
    await sleep(2500);
    await pMap(key, 6, async (p) => pages.get(p).runs.push(await grab(p)));
  }
  for (const p of PATHS) {
    const runs = pages.get(p).runs;
    // eine Seite mit Fehlerstatus im letzten Abruf noch einmal versuchen
    if (runs.at(-1).status !== 200) { await sleep(2000); runs.push(await grab(p)); }
    pages.get(p).last = runs.at(-1);
  }
}

/* ---------- verify:hnl im Hintergrund ---------- */
function startHnlVerify() {
  if (SKIP_HNL) return null;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [new URL("./verify-hnl.mjs", import.meta.url).pathname], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (e) => resolve({ error: String(e.message) }));
    child.on("close", (code) => resolve({ out, code }));
  });
}

/* ---------- Ablauf ---------- */
const countryDe = loadCountryDe(ROOT);
let repoText = {};
try { repoText.sportMeta = readFileSync(new URL("src/lib/sport-meta.ts", ROOT), "utf8"); } catch { /* */ }

const hnlVerify = startHnlVerify();
const ctx = {
  base: BASE, R, now, countryDe, repoText, hnlVerify, paths: PATHS,
  linkPages: PATHS.filter((p) => !p.includes("/bildnachweise")),
  page: (p) => pages.get(p),
  allPages: () => [...pages],
};

const [espnRes, nlRes] = await Promise.allSettled([loadEspnMatches(countryDe), loadNlGroup(countryDe), loadPages()]).then((r) => r.slice(0, 2));
if (espnRes.status === "fulfilled") { ctx.espn = espnRes.value; for (const n of espnRes.value.notes) R.warn("ESPN", n); } else { ctx.espnErr = espnRes.reason?.message; R.warn("ESPN", "Länderspiel-Daten nicht abrufbar", ctx.espnErr); }
if (nlRes.status === "fulfilled") ctx.nl = nlRes.value; else ctx.nlErr = nlRes.reason?.message;

const run = async (name, fn) => {
  try { await fn(ctx); } catch (e) { R.fail(name, `Prüfung abgestürzt: ${e.message}`, (e.stack ?? "").split("\n").slice(1, 3).join(" ")); }
};
log("Prüfungen …");
await run("Frische (ISR)", W.checkFreshness);
await run("Vatreni · nächstes Spiel", D.checkNextMatch);
await run("Vatreni · Ergebnisse", D.checkResults);
await run("Vatreni · Spielseiten", D.checkSpielSeiten);
await run("LIVE-Leiste", D.checkLiveBar);
await run("HNL-Tabelle", D.checkHnl);
await run("HNL · Spiele", D.checkHnlGames);
await run("Nations League", D.checkNations);
await run("Demnächst", D.checkUpcoming);
await run("Sport · kuratierte Spiele", D.checkCurated);
await run("Sprachtrennung", W.checkLanguage);
await run("Wien", W.checkVienna);
await run("Schlagzeilen", W.checkNews);
await run("Links & Bilder", W.checkLinksImages);
if (!SKIP_HNL) log("Warte auf verify:hnl (TheSportsDB-Rate-Limit, ca. 2 Min.) …");
await run("HNL-Gegenprobe", D.checkHnlVerify);

const secs = Math.round((Date.now() - started) / 1000);
console.log(`kroatien-sport-live · verify:all · ${BASE} · ${fmtLocal(now)} MEZ · ${secs} s`);
R.print();
const f = R.count("FAIL"), w = R.count("WARN"), o = R.count("OK");
console.log(`\n══ Ergebnis: ${o} OK · ${w} WARN · ${f} FAIL ${f ? "→ FEHLER auf der Seite" : w ? "→ WARN-Punkte von Hand prüfen" : "→ alles in Ordnung"}`);
if (w + f) {
  console.log("\nVon Hand zu prüfen (nur WARN/FAIL):");
  for (const r of R.rows.filter((x) => x.level !== "OK")) console.log(`  [${r.level}] ${r.section}: ${r.title}`);
}
if (AS_JSON) console.log("JSON " + JSON.stringify({ url: BASE, at: now.toISOString(), ok: o, warn: w, fail: f, problems: R.rows.filter((x) => x.level !== "OK") }));
process.exit(f ? 1 : 0);
