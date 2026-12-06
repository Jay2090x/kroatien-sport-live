// Seiten-Checks: Sprache, Wien/Vienna, Schlagzeilen-Regression, Frische, Links und Bilder.
import { fetchText, fmtLocal, pMap, tokens, uiTokens, fold, decode } from "./core.mjs";
import { parseNews, parseStand } from "./parse.mjs";

const H = 3600e3;

/* ---------- Frische (Stand-Zeiten) ---------- */
export function checkFreshness(ctx) {
  const S = "Frische (ISR)";
  const { R, now } = ctx;
  for (const [path, lang] of [["/", "de"], ["/hr", "hr"], ["/sport", "de"], ["/hr/sport", "hr"], ["/vatreni", "de"], ["/hr/vatreni", "hr"]]) {
    const pg = ctx.page(path);
    const newest = (run) => { const s = parseStand(run.tokens, lang, now); return s.length ? Math.max(...s) : null; };
    const first = newest(pg.runs[0]), last = newest(pg.runs.at(-1));
    if (last == null) { R.warn(S, `${path}: kein „Stand“-Zeitstempel gefunden`); continue; }
    const ageMin = Math.round((now - last) / 60e3);
    const note = first != null && first < last ? ` (1. Abruf war ${Math.round((last - first) / 60e3)} min älter: ISR-Erstabruf, bekannt)` : "";
    if (ageMin > 12 * 60) R.fail(S, `${path}: neuester Stand ${fmtLocal(new Date(last))} ist ${Math.round(ageMin / 60)} h alt`, "Seite aktualisiert sich nicht mehr");
    else if (ageMin > 180) R.warn(S, `${path}: neuester Stand ${fmtLocal(new Date(last))} ist ${Math.round(ageMin / 60)} h alt`, "auch nach mehreren Abrufen – Revalidierung/Quelle prüfen");
    else R.ok(S, `${path}: Stand ${fmtLocal(new Date(last))} (${ageMin} min alt)${note}`);
  }
  const bad = [];
  for (const [path, p] of ctx.allPages()) {
    const r = p.runs.at(-1);
    if (r.status !== 200) bad.push(`${path}: HTTP ${r.status || r.error}`);
  }
  if (bad.length) R.fail(S, `${bad.length} Seite(n) nicht mit HTTP 200 abrufbar`, bad.join("\n"));
  else R.ok(S, `alle ${ctx.allPages().length} abgerufenen Seiten antworten mit HTTP 200`);
}

/* ---------- Sprachtrennung ---------- */
// Stichproben: Wörter der Oberfläche, die in der jeweils anderen Sprache nie vorkommen dürfen.
const HR_UI = ["Utakmice", "Rezultati", "Tablica", "Vijesti", "Sljedeća", "Najava", "Uživo", "Prijenos", "Izvještaj", "Kalendar", "Igrači", "Momčad", "Odgođeno", "Stanje", "Izvor", "Sezona", "Posljednji", "Pretplata", "Kviz", "Nogomet", "Košarka", "Rukomet", "Borilački", "Uskoro", "Pobjeda", "Poraz", "Svi", "Danas", "Sutra", "Kolo"];
const DE_UI = ["Nächstes", "Heute", "Morgen", "Demnächst", "Ergebnisse", "Tabelle", "Spielbericht", "Uhr", "Alle", "Quelle", "Stand", "Gruppe", "Runde", "Verschoben", "Vorschau", "Fußball", "Kampfsport", "Basketball", "Handball", "Zurück", "Mehr", "Sieg", "Niederlage", "Unentschieden", "Spielplan", "Kader", "Spieler", "Aktuell", "Startseite", "Spiele", "Datenquellen", "Kroatien", "Tschechien", "Spanien", "Irland", "Weitere", "Nächster", "Letzter", "Kampf"];
const wordRx = (w) => new RegExp(`(?<![\\p{L}\\d])${w}(?![\\p{L}\\d])`, "u");

export function checkLanguage(ctx) {
  const S = "Sprachtrennung DE/HR";
  const { R } = ctx;
  const dePages = ctx.paths.filter((p) => !p.startsWith("/hr"));
  const hrPages = ctx.paths.filter((p) => p.startsWith("/hr"));
  const scan = (pages, words, label) => {
    const hits = new Map();
    for (const path of pages) {
      const html = ctx.page(path).last.html;
      const text = uiTokens(html).join(" | ").replace(/Kroatien Sport Live/g, "");
      for (const w of words) {
        const rx = wordRx(w);
        const m = text.match(rx);
        if (m) {
          const i = text.indexOf(m[0]);
          const ctxText = text.slice(Math.max(0, i - 30), i + w.length + 30);
          const key = w;
          if (!hits.has(key)) hits.set(key, []);
          hits.get(key).push(`${path} „…${ctxText}…“`);
        }
      }
    }
    return hits;
  };
  // Erwartete Eigennamen/Marken: auf DE-Seiten ist "Hrvatska" als Wort nicht erlaubt, außer in Kurznamen wie "HR"
  const hrInDe = scan(dePages, HR_UI, "de");
  const deInHr = scan(hrPages, DE_UI, "hr");
  const fmt = (m) => [...m].slice(0, 12).map(([w, l]) => `„${w}“ ×${l.length}: ${l[0]}`).join("\n");
  if (hrInDe.size) R.fail(S, `DE-Seiten enthalten ${hrInDe.size} kroatische(s) Oberflächenwort/-wörter`, fmt(hrInDe));
  else R.ok(S, `${dePages.length} DE-Seiten ohne kroatische Oberflächenwörter (${HR_UI.length} Stichwörter)`);
  if (deInHr.size) R.fail(S, `HR-Seiten enthalten ${deInHr.size} deutsche(s) Oberflächenwort/-wörter`, fmt(deInHr));
  else R.ok(S, `${hrPages.length} HR-Seiten ohne deutsche Oberflächenwörter (${DE_UI.length} Stichwörter)`);
  // <html lang> muss schon im HTML-Quelltext stimmen (Crawler, ohne JS). Boot-Skript allein reicht nicht.
  const htmlLang = (p) => ctx.page(p).last.html.match(/<html[^>]*\blang="([^"]+)"/)?.[1] ?? "";
  const hrBad = ctx.paths.filter((p) => p.startsWith("/hr")).filter((p) => !htmlLang(p).toLowerCase().startsWith("hr"));
  const deBad = ctx.paths.filter((p) => !p.startsWith("/hr")).filter((p) => !htmlLang(p).toLowerCase().startsWith("de"));
  if (hrBad.length || deBad.length) R.fail(S, "falsches <html lang>", [...hrBad.map((p) => `${p}: lang="${htmlLang(p)}" statt "hr"`), ...deBad.map((p) => `${p}: lang="${htmlLang(p)}" statt "de"`)].join("\n"));
  else R.ok(S, "<html lang> passt auf allen Seiten (DE lang=\"de\", HR lang=\"hr\", schon im Quelltext)");
  // Schlagzeilen-Sprache
  const wrong = [];
  for (const path of ctx.paths) {
    const want = path.startsWith("/hr") ? "hr" : "de";
    for (const n of parseNews(ctx.page(path).last.html)) if (n.lang && n.lang !== want) wrong.push(`${path}: [${n.lang}] ${n.title.slice(0, 80)} (${n.source})`);
  }
  if (wrong.length) R.fail(S, `${wrong.length} Schlagzeile(n) in der falschen Sprache`, wrong.slice(0, 10).join("\n"));
  else R.ok(S, "alle Schlagzeilen tragen die Sprache der Seite (DE-Seiten nur DE, HR-Seiten nur HR)");
}

/* ---------- Wien / Vienna ---------- */
const VIENNA = /(?<![\p{L}\d])(?:wien(?:er|erin|erinnen|s)?|vienna|viennese|beč(?:a|u|om|k[aeiou]\p{L}*)?)(?![\p{L}\d])/iu;
export async function checkVienna(ctx) {
  const S = "Kein „Wien“";
  const { R, base } = ctx;
  const hits = [];
  const scripts = [];
  for (const [path, p] of ctx.allPages()) {
    const html = p.runs.at(-1).html;
    const visible = tokens(html.replace(/<script[\s\S]*?<\/script>/g, "")).join(" | ");
    const mv = visible.match(VIENNA);
    if (mv) hits.push(`${path}: …${visible.slice(Math.max(0, visible.search(VIENNA) - 40), visible.search(VIENNA) + 40)}…`);
    // Attribute (alt, title, content, aria-label)
    for (const a of html.matchAll(/\b(?:alt|title|content|aria-label|placeholder)="([^"]*)"/g)) if (VIENNA.test(decode(a[1]))) hits.push(`${path}: Attribut „${decode(a[1]).slice(0, 80)}“`);
    for (const s of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) if (VIENNA.test(s[1])) { scripts.push(path); break; }
  }
  // Zusätzlich: sitemap.xml, robots.txt, API-Antworten
  for (const extra of ["/sitemap.xml", "/robots.txt", "/api/live-bar?lang=de", "/api/live-bar?lang=hr"]) {
    const r = await fetchText(base + extra + (extra.includes("?") ? `&vb=${Date.now()}` : ""));
    if (VIENNA.test(r.text)) hits.push(`${extra}: …${r.text.slice(Math.max(0, r.text.search(VIENNA) - 40), r.text.search(VIENNA) + 40)}…`);
  }
  const n = ctx.allPages().length;
  if (hits.length) R.fail(S, `„Wien/Vienna“ auf der Seite gefunden (${hits.length}×)`, hits.slice(0, 10).join("\n"));
  else R.ok(S, `kein Wien/Vienna/Beč in sichtbarem Text, Attributen, sitemap, robots und API (${n} Seiten)`);
  if (scripts.length) R.warn(S, `Wien/Vienna im eingebetteten Skript-Payload (nicht sichtbar) auf ${[...new Set(scripts)].length} Seite(n)`, [...new Set(scripts)].slice(0, 6).join(", "));
}

/* ---------- Schlagzeilen-Regression ---------- */
// Spiegel der Ausschlussmuster aus src/lib/sources/news.ts – diese dürfen nie im Feed stehen.
const LIVETICKER = /live-?ticker|^live\s*[:|]\s*[^:]{3,60}\s[-–—]\s[^:]{3,60}$|^(?:tor|gelbe karte|gelb-?rote karte|rote karte|elfmeter|wechsel)\s+[-–—]\s|\|\s*[a-z]{2,4}-[a-z]{2,4}\s*$/i;
const SPAM = /\[\[|\]\]|==|'''|\+~|[\^~@$][\^~@$+!\[\]]{2,}|[\^~@$+!\[\]]{2,}[\^~@$]|\[[^\]]*!\]|u[zž]ivo prijenos gledati|gledati online|live ?stream|stream kostenlos|free live|\p{Script=Cyrillic}|\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/iu;
const TV_SRC = /tele\.at|tvspielfilm|tv spielfilm|tv-?today|tv-?media|h(?:ö|oe)rzu|prisma\.de|klack\.de|tvmovie|tv movie|tv digital/i;
const BAD_SRC = /suara[a-z]*\.id|\bsuara\b|vietnam\.vn|baomoi|vietnamplus|vtc\.vn|znews|24h\.com\.vn|unione ?sarda|howl\.link|podtail|podbean|podcasts\.apple|spreaker|\bfupa\b/i;
const REUPLOAD = /\s\|\s[^|]*\s\|\s|\((?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{9,12}\)\s*$/;
// Heuristiken (WARN, von Hand prüfen): Ticket-/Kader-/Tabellen-/Programmseiten statt Meldungen
const PAGEY = [
  [/\btickets?\b|eintrittskarten|karten(?:vorverkauf| kaufen)|ticketpreis|ulaznice/i, "Ticket-Seite"],
  [/\bkader\b(?:\s+(?:20\d\d|&|und|-)|übersicht|\s*:)|\bsquad\b|\bkadar\b|aufgebot (?:und|&)|spielerliste|marktwert/i, "Kader-/Squad-Seite"],
  [/\b(?:tabelle|ergebnisse|spielplan|fixtures|standings|table|rezultati|tablica)\b\s*(?:[&:\-–|]|20\d\d|\d+\.\s*spieltag|$)/i, "Tabellen-/Ergebnisseite"],
  [/zeitversetzt|wiederholung|im tv|tv-?übertragung|wo l(?:ä|ae)uft|übertragung|livestream|live-?übertragung|gdje gledati|prijenos/i, "TV-/Übertragungs-Eintrag"],
  [/quoten|wett-?tipp|prognose und tipp|vorschau und tipps?/i, "Wett-/Tipp-Seite"],
];
const URL_PAGEY = /\/(?:live-?ticker|ticker|tickets?|kader|squad|aufstellung|tabelle|table|standings|spielplan|fixtures|ergebnisse|results|spielbericht|match-?center|livescore)(?:\/|\?|$|-)/i;
const tokenSet = (s) => new Set(fold(s).replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2));
const jaccard = (a, b) => { const i = [...a].filter((x) => b.has(x)).length; return i / (a.size + b.size - i || 1); };

export function checkNews(ctx) {
  const S = "Schlagzeilen";
  const { R, now } = ctx;
  const seen = new Map();
  for (const path of ctx.paths) {
    for (const n of parseNews(ctx.page(path).last.html)) {
      const k = `${path.startsWith("/hr") ? "hr" : "de"}|${n.title}|${n.source}`;
      if (!seen.has(k)) seen.set(k, { ...n, pages: new Set() });
      seen.get(k).pages.add(path);
    }
  }
  const all = [...seen.values()];
  const byLang = (l) => all.filter((n) => (n.lang || "") === l);
  if (!all.length) return R.warn(S, "keine Schlagzeilen auf den abgerufenen Seiten gefunden – Parser/Markup prüfen");
  const fail = [], warn = [];
  const yearNow = now.getFullYear();
  for (const n of all) {
    const where = `[${n.lang.toUpperCase()} ${[...n.pages].join(",")}] „${n.title.slice(0, 90)}“ (${n.source})`;
    if (LIVETICKER.test(n.title)) fail.push(`Ticker-Seite/-Ereignis: ${where}`);
    if (SPAM.test(n.title) || SPAM.test(n.source)) fail.push(`Spam/Stream-Köder: ${where}`);
    if (REUPLOAD.test(n.title)) fail.push(`Video-Reupload: ${where}`);
    if (TV_SRC.test(n.source) || BAD_SRC.test(n.source)) fail.push(`ausgeschlossene Quelle: ${where}`);
    if (VIENNA.test(n.title)) fail.push(`Wien/Vienna im Titel: ${where}`);
    if (URL_PAGEY.test(decodeURIComponent(n.url))) warn.push(`URL sieht nach Ticker/Ticket/Kader/Tabelle aus (${n.url.slice(0, 80)}): ${where}`);
    for (const [rx, label] of PAGEY) if (rx.test(n.title)) warn.push(`${label}? ${where}`);
    // Sportart-Tag
    const emoji = n.emoji;
    const t = n.title;
    const combat = /\bufc\b|\bmma\b|soldi[cć]|hrgovi[cć]|boks|boxen|boxing|borilačk|kampf/i.test(t);
    if (emoji === "🥋" && !combat) warn.push(`Tag 🥋 Kampfsport ohne Kampfsport-Bezug im Titel: ${where}`);
    if (n.tag === "Vatreni" && /\bfrauen|women|\bžen(?:e|sk)|damen/i.test(t)) warn.push(`Frauen-Meldung mit Vatreni-Tag: ${where}`);
    if (n.sport && /handball|rukomet/i.test(t) && n.sport !== "handball") warn.push(`Handball-Titel als „${n.sport}“ getaggt: ${where}`);
    if (n.sport && /\btennis|\batp\b|\bwta\b|tenis/i.test(t) && n.sport !== "tennis") warn.push(`Tennis-Titel als „${n.sport}“ getaggt: ${where}`);
    if (n.sport && /\bnba\b|basketball|košark/i.test(t) && n.sport !== "basketball") warn.push(`Basketball-Titel als „${n.sport}“ getaggt: ${where}`);
    // Datum
    const ts = Date.parse(n.time ?? "");
    if (!Number.isFinite(ts)) warn.push(`ohne Zeitstempel: ${where}`);
    else {
      if (ts > now.getTime() + 15 * 60e3) fail.push(`Datum in der Zukunft (${fmtLocal(new Date(ts))}): ${where}`);
      const slow = [...n.pages].every((p) => /kroatien-(innovativ|kultur)/.test(p)); // Kultur-/Innovations-Seiten: langsamer Takt
      const maxDays = slow ? 45 : 14;
      if (now.getTime() - ts > maxDays * 24 * H) warn.push(`älter als ${maxDays} Tage (${fmtLocal(new Date(ts))}) im Feed: ${where}`);
    }
    const oldYear = t.match(/(?<![\d:.])(20(?:0\d|1\d|2[0-5]))(?![\d:])/);
    if (oldYear && +oldYear[1] < yearNow && !/\b(?:nach|seit|nakon|od)\b/i.test(t) && !/\bsaison\b|\bseason\b|sezon/i.test(t) && !/weltmeisterschaft|\bwm\b|\bem\b|euro|fifa|world cup|ucl/i.test(t)) warn.push(`nennt Jahr ${oldYear[1]} – alte Meldung mit neuem Datum? ${where}`);
  }
  // Duplikate je Seitensprache
  for (const l of ["de", "hr"]) {
    const list = byLang(l);
    const toks = list.map((n) => tokenSet(n.title));
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const sim = jaccard(toks[i], toks[j]);
      if (sim >= 0.6) warn.push(`Duplikat? [${l.toUpperCase()}] (${Math.round(sim * 100)} % gleich) „${list[i].title.slice(0, 70)}“ (${list[i].source}) ↔ „${list[j].title.slice(0, 70)}“ (${list[j].source})`);
    }
    const norm = new Map();
    for (const n of list) { const k = fold(n.title); if (norm.has(k) && norm.get(k).source !== n.source) warn.push(`gleicher Titel von zwei Quellen [${l.toUpperCase()}]: „${n.title.slice(0, 80)}“`); norm.set(k, n); }
  }
  const uniq = (a) => [...new Set(a)];
  if (fail.length) R.fail(S, `${uniq(fail).length} Schlagzeile(n) verletzen Ausschlussregeln`, uniq(fail).slice(0, 12).join("\n"));
  if (warn.length) R.warn(S, `${uniq(warn).length} Schlagzeile(n) auffällig (Heuristik, bitte ansehen)`, uniq(warn).slice(0, 14).join("\n"));
  if (!fail.length && !warn.length) R.ok(S, `${all.length} Schlagzeilen (DE ${byLang("de").length}, HR ${byLang("hr").length}): keine Ticker-/Ticket-/Kader-/Tabellen-Treffer, keine Duplikate, keine alten Daten`);
  else if (!fail.length) R.ok(S, `Ausschlussregeln (Ticker, Spam, Reupload, ausgeschlossene Quellen, Wien, Zukunftsdaten) bei ${all.length} Schlagzeilen eingehalten`);
}

/* ---------- Links und Bilder ---------- */
const ALLOWED_IMG_HOSTS = [/(^|\.)wikimedia\.org$/, /(^|\.)ytimg\.com$/, /(^|\.)youtube-nocookie\.com$/, /(^|\.)espncdn\.com$/, /(^|\.)thesportsdb\.com$/];
export async function checkLinksImages(ctx) {
  const S = "Links & Bilder";
  const { R, base } = ctx;
  const origin = new URL(base).origin;
  const links = new Map(), imgs = new Map();
  for (const path of ctx.linkPages) {
    const html = ctx.page(path).last.html;
    for (const m of html.matchAll(/<a\b[^>]*?\bhref="([^"#]+)(?:#[^"]*)?"/g)) {
      let h = decode(m[1]);
      if (h.startsWith(origin)) h = h.slice(origin.length) || "/";
      if (!h.startsWith("/") || h.startsWith("//") || h.startsWith("/api/") || h.startsWith("/_next/")) continue;
      if (!links.has(h)) links.set(h, path);
    }
    for (const m of html.matchAll(/<img\b[^>]*?\bsrc="([^"]+)"/g)) {
      const s = decode(m[1]);
      if (!imgs.has(s)) imgs.set(s, path);
    }
  }
  const linkList = [...links].slice(0, 400);
  const res = await pMap(linkList, 8, async ([h, from]) => {
    const r = await fetchText(base + h, { retries: 1, timeoutMs: 40000 });
    return { h, from, status: r.status, err: r.error };
  });
  const brokenL = res.filter((r) => r.status === 0 || r.status >= 400);
  if (brokenL.length) R.fail(S, `${brokenL.length} defekte interne Links (von ${linkList.length} geprüft)`, brokenL.slice(0, 15).map((r) => `${r.h} → HTTP ${r.status || r.err} (verlinkt von ${r.from})`).join("\n"));
  else R.ok(S, `${linkList.length} interne Links (DE+HR) antworten ohne Fehler${links.size > linkList.length ? ` (Stichprobe aus ${links.size})` : ""}`);

  const seenImg = new Set();
  const imgList = [];
  for (const [s, from] of imgs) {
    let key = s;
    if (s.startsWith("/_next/image")) { try { key = new URL(s, origin).searchParams.get("url") ?? s; } catch { /* */ } }
    if (seenImg.has(key) || s.startsWith("data:")) continue;
    seenImg.add(key);
    imgList.push([s, from]);
  }
  const hosts = new Map();
  const ires = await pMap(imgList.slice(0, 300), 8, async ([s, from]) => {
    const url = s.startsWith("http") ? s : base + s;
    const host = new URL(url).host;
    hosts.set(host, (hosts.get(host) ?? 0) + 1);
    const r = await fetchText(url, { retries: 1, timeoutMs: 40000 });
    return { s, from, status: r.status, type: r.headers.get("content-type") ?? "", host, size: r.text.length };
  });
  const brokenI = ires.filter((r) => r.status !== 200 || !/^image\//.test(r.type) || r.size === 0);
  if (brokenI.length) R.fail(S, `${brokenI.length} defekte Bilder (von ${ires.length} geprüft)`, brokenI.slice(0, 12).map((r) => `${r.s.slice(0, 110)} → HTTP ${r.status}, ${r.type || "kein Typ"} (auf ${r.from})`).join("\n"));
  else R.ok(S, `${ires.length} Bilder (DE+HR) laden mit HTTP 200 und Bild-Typ`);
  const ext = [...hosts].filter(([h]) => h !== new URL(origin).host);
  const foreign = ext.filter(([h]) => !ALLOWED_IMG_HOSTS.some((rx) => rx.test(h)));
  if (foreign.length) R.warn(S, "Bilder von Hosts außerhalb der Erlaubnisliste (Wikimedia/YouTube/ESPN/TheSportsDB)", foreign.map(([h, n]) => `${h} ×${n}`).join(", "));
  // Next-Image-Quellen
  const srcHosts = new Map();
  for (const [s] of imgs) if (s.startsWith("/_next/image")) { try { const u = new URL(new URL(s, origin).searchParams.get("url") ?? "", origin); srcHosts.set(u.host, (srcHosts.get(u.host) ?? 0) + 1); } catch { /* */ } }
  const foreignSrc = [...srcHosts].filter(([h]) => h !== new URL(origin).host && !ALLOWED_IMG_HOSTS.some((rx) => rx.test(h)));
  if (foreignSrc.length) R.warn(S, "Next-Image-Quellen außerhalb der Erlaubnisliste", foreignSrc.map(([h, n]) => `${h} ×${n}`).join(", "));
  else R.ok(S, `Bildquellen: ${[...srcHosts.keys(), ...ext.map(([h]) => h)].filter((v, i, a) => a.indexOf(v) === i).join(", ") || "nur eigene"}`);
}
