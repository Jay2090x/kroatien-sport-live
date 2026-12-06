// Gemeinsame Hilfen für scripts/verify-all.mjs (nur Node-Bordmittel, keine Abhängigkeiten).
import { readFileSync } from "node:fs";

export const TZ = "Europe/Berlin"; // identisch zur Seitenzeit (MEZ/MESZ)
export const UA = "KroatienSportLive-verify/2.0"; // ESPN antwortet auf User-Agents mit URL ("+https://…") mit 403
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- Bericht ---------- */
export class Report {
  constructor() {
    this.rows = [];
  }
  add(level, section, title, detail = "") {
    this.rows.push({ level, section, title, detail });
  }
  ok(section, title, detail) { this.add("OK", section, title, detail); }
  warn(section, title, detail) { this.add("WARN", section, title, detail); }
  fail(section, title, detail) { this.add("FAIL", section, title, detail); }
  count(level) { return this.rows.filter((r) => r.level === level).length; }
  print(out = console.log) {
    let sec = "";
    for (const r of this.rows) {
      if (r.section !== sec) {
        sec = r.section;
        out(`\n── ${sec}`);
      }
      const tag = r.level.padEnd(4);
      const lines = String(r.detail || "").split("\n").filter(Boolean);
      out(`[${tag}] ${r.title}${lines.length ? " – " + lines[0] : ""}`);
      for (const l of lines.slice(1)) out(`         ${l}`);
    }
  }
}

/* ---------- Netz ---------- */
export async function fetchText(url, { timeoutMs = 30000, headers = {}, retries = 2, method = "GET" } = {}) {
  let last;
  for (let i = 0; i <= retries; i++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { method, headers: { "User-Agent": UA, ...headers }, signal: ctl.signal, redirect: "follow" });
      const text = method === "HEAD" ? "" : await res.text();
      clearTimeout(t);
      if (res.status >= 500 && i < retries) { await sleep(1500 * (i + 1)); continue; }
      return { ok: res.ok, status: res.status, text, headers: res.headers, url: res.url };
    } catch (e) {
      clearTimeout(t);
      last = e;
      if (i < retries) await sleep(1500 * (i + 1));
    }
  }
  return { ok: false, status: 0, text: "", headers: new Headers(), error: String(last?.message ?? last) };
}
export async function fetchJson(url, opts) {
  const r = await fetchText(url, opts);
  if (!r.ok) throw new Error(`HTTP ${r.status || r.error} ${url}`);
  return JSON.parse(r.text);
}
export async function pMap(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    })
  );
  return out;
}

/* ---------- Text ---------- */
export const fold = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/ß/g, "ss");
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", shy: "" };
export const decode = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);

/** HTML → Liste sichtbarer Text-Tokens (ein Token pro Textknoten, ohne script/style). */
export function tokens(html) {
  const s = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "");
  return decode(s.replace(/<[^>]+>/g, "\n"))
    .split("\n")
    .map((x) => x.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}
/** sichtbarer Text ohne Links auf fremde Seiten (Schlagzeilen/Clip-Titel sind Fremdinhalt, keine Oberfläche) */
export function uiTokens(html) {
  return tokens(
    html
      .replace(/<a\b[^>]*href="https?:\/\/(?!kroatien-sport-live)[^"]*"[^>]*>[\s\S]*?<\/a>/g, " ")
      .replace(/<ul class="news">[\s\S]*?<\/ul>/g, " ")
  );
}

/* ---------- Zeit ---------- */
const dtf = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function parts(d) {
  const o = {};
  for (const p of dtf.formatToParts(d)) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day, hh: +o.hour, mm: +o.minute };
}
export const ymdOf = (d) => { const p = parts(d); return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`; };
export const hmOf = (d) => { const p = parts(d); return `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`; };
const offsetMin = (ms) => { const p = parts(new Date(ms)); return Math.round((Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm) - Math.floor(ms / 60000) * 60000) / 60000); };
/** lokale Zeit (MEZ/MESZ) → Date */
export function zoned(y, m, d, hh = 0, mm = 0) {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let t = guess - offsetMin(guess) * 60000;
  t = guess - offsetMin(t) * 60000;
  return new Date(t);
}
export const fmtLocal = (d) => `${ymdOf(d).split("-").reverse().join(".")} ${hmOf(d)}`;

const MONTH_PREFIX = {
  de: ["jan", "feb", "mar", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "dez"],
  hr: ["sij", "vel", "ozu", "tra", "svi", "lip", "srp", "kol", "ruj", "lis", "stu", "pro"],
};
export function monthIdx(word, lang) {
  const f = fold(word);
  const i = MONTH_PREFIX[lang].findIndex((p) => f.startsWith(p));
  return i < 0 ? null : i + 1;
}
/** Tag+Monat ohne Jahr → nächstliegendes Datum zu `ref` */
export function nearestYear(day, month, ref = new Date(), h = 12, mi = 0) {
  const y0 = parts(ref).y;
  let best = null;
  for (const y of [y0 - 1, y0, y0 + 1]) {
    const d = zoned(y, month, day, h, mi);
    if (best == null || Math.abs(d - ref) < Math.abs(best - ref)) best = d;
  }
  return best;
}

/* ---------- Länder-/Vereinsnamen aus dem Repo (gleiche Quelle wie die Seite) ---------- */
export function loadCountryDe(root) {
  try {
    const src = readFileSync(new URL("src/lib/names.ts", root), "utf8");
    const block = src.slice(src.indexOf("const COUNTRY_DE"), src.indexOf("export function countryDe"));
    const map = new Map();
    for (const m of block.matchAll(/^\s*(?:"([^"]+)"|([A-Za-z][\w ]*)):\s*"([^"]+)",?\s*$/gm)) map.set(m[1] ?? m[2], m[3]);
    return map;
  } catch {
    return new Map();
  }
}
