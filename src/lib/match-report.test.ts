import test from "node:test";
import assert from "node:assert/strict";
import { buildMatchReport, dePts, espnExtra, goalsReliable, hrPlural, hash, minuteValue, reportText, type ReportEvent, type ReportInput } from "./match-report.ts";

const ev = (kind: ReportEvent["kind"], minute: string, side: "home" | "away" | null, name: string | null): ReportEvent => ({ kind, minute, side, name });

const base = (over: Partial<ReportInput> = {}): ReportInput => ({
  id: "401861178",
  lang: "de",
  state: "post",
  home: { name: "Kroatien", score: 2 },
  away: { name: "Tschechien", score: 1 },
  halfTime: [1, 1],
  events: [ev("goal", "2'", "home", "Ivan Perišić"), ev("goal", "84'", "away", "Adam Hlozek"), ev("goal", "87'", "home", "Lovro Majer")],
  ...over,
});
const text = (i: ReportInput) => reportText(buildMatchReport(i));
const both = (over: Partial<ReportInput> = {}) => [text(base({ ...over, lang: "de" })), text(base({ ...over, lang: "hr" }))];

test("Standardfall: Ergebnis, Halbzeit und Torschützen mit Minute (DE)", () => {
  const t = text(base());
  assert.match(t, /2:1/);
  assert.match(t, /Halbzeit 1:1|zur Pause hatte es 1:1/);
  assert.match(t, /(Ivan Perišić \(2'\)|2' Ivan Perišić)/);
  assert.match(t, /(Lovro Majer \(87'\)|87' Lovro Majer)/);
  assert.match(t, /(Adam Hlozek \(84'\)|84' Adam Hlozek)/);
});

test("Standardfall (HR): Ergebnis, poluvrijeme, strijelci", () => {
  const t = text(base({ lang: "hr", home: { name: "Hrvatska", score: 2 }, away: { name: "Češka", score: 1 } }));
  assert.match(t, /2:1/);
  assert.match(t, /poluvrijeme 1:1|poluvremenu je bilo 1:1/);
  assert.match(t, /(Ivan Perišić \(2'\)|2' Ivan Perišić)/);
  assert.match(t, /Hrvatska/);
});

test("2–4 Sätze, nie mehr als 4, auch mit Karten und Tabelle", () => {
  const i = base({
    events: [...base().events!, ev("red", "79'", "away", "Test Spieler"), ev("pen-miss", "50'", "home", "Ivan Perišić"), ev("yellow", "20'", "home", "A"), ev("yellow", "30'", "away", "B")],
    cards: { yellow: [1, 1], red: [0, 1] },
    table: { league: "SuperSport HNL", home: { points: 10, pointsBefore: 7, rank: 2, rankBefore: 3 }, away: { points: 5, pointsBefore: 5, rank: 7, rankBefore: 6 } },
  });
  for (const lang of ["de", "hr"] as const) {
    const r = buildMatchReport({ ...i, lang })!;
    assert.ok(r.sentences.length >= 2 && r.sentences.length <= 4, `${lang}: ${r.sentences.length}`);
    assert.ok(r.sentences.every((s) => s.endsWith(".")));
    assert.match(r.sentences[0], /2:1/); // Ergebnis steht immer vorn
  }
});

test("Wortwahl ist pro Spiel-ID stabil, variiert aber zwischen Spielen", () => {
  const a = text(base());
  for (let k = 0; k < 5; k++) assert.equal(text(base()), a);
  const variants = new Set<string>();
  for (let n = 1000; n < 1100; n++) variants.add(text(base({ id: String(n) })));
  assert.ok(variants.size >= 8, `nur ${variants.size} Varianten`);
  assert.equal(hash("x"), hash("x"));
});

test("fehlende Daten: ohne Ereignisse bleibt nur das Ergebnis (kein Raten)", () => {
  for (const lang of ["de", "hr"] as const) {
    const r = buildMatchReport(base({ lang, events: null, halfTime: null }))!;
    assert.equal(r.sentences.length, 1);
    assert.match(r.sentences[0], /2:1/);
  }
});

test("Torliste passt nicht zum Endstand → keine Torschützen", () => {
  const i = base({ events: [ev("goal", "2'", "home", "Ivan Perišić")] }); // 2:1 aber nur 1 Tor in der Liste
  assert.equal(goalsReliable(i), false);
  const t = text(i);
  assert.doesNotMatch(t, /Perišić/);
  assert.match(t, /2:1/);
});

test("Tor ohne Namen oder ohne Mannschaft → Liste unzuverlässig", () => {
  assert.equal(goalsReliable(base({ events: [ev("goal", "2'", "home", null), ev("goal", "3'", "home", "A"), ev("goal", "4'", "away", "B")] })), false);
  assert.equal(goalsReliable(base({ events: [ev("goal", "2'", null, "A"), ev("goal", "3'", "home", "A"), ev("goal", "4'", "away", "B")] })), false);
});

test("kein Ergebnis oder nicht begonnen → kein Bericht", () => {
  assert.equal(buildMatchReport(base({ state: "pre" })), null);
  assert.equal(buildMatchReport(base({ state: "unknown" })), null);
  assert.equal(buildMatchReport(base({ home: { name: "A", score: null } })), null);
});

test("0:0: torlos, keine Torschützen, keine erfundenen Tore", () => {
  for (const lang of ["de", "hr"] as const) {
    const t = text(base({ lang, home: { name: "Dinamo Zagreb", score: 0 }, away: { name: "Osijek", score: 0 }, events: [], halfTime: [0, 0] }));
    assert.match(t, /0:0/);
    assert.match(t, lang === "de" ? /torlos|kein Tor/i : /bez golova|nijedan gol/);
    assert.doesNotMatch(t, /Halbzeit|poluvrijeme|Torschützen|Strijelci/);
  }
});

test("Eigentor wird der gutgeschriebenen Mannschaft zugeordnet und gekennzeichnet", () => {
  const i = base({
    home: { name: "Everton", score: 1 },
    away: { name: "Liverpool", score: 1 },
    halfTime: null,
    events: [ev("owngoal", "25'", "home", "Jeremie Frimpong"), ev("goal", "60'", "away", "Mo Salah")],
  });
  assert.equal(goalsReliable(i), true);
  const [de, hr] = both(i);
  assert.match(de, /Frimpong \(25' Eigentor\)|Frimpong \(Eigentor, Everton\)/);
  assert.match(hr, /Frimpong \(25' autogol\)|Frimpong \(autogol, Everton\)/);
  // falsche Zuordnung (Eigentor der anderen Seite) würde den Endstand verfehlen
  assert.equal(goalsReliable({ ...i, events: [ev("owngoal", "25'", "away", "Jeremie Frimpong"), ev("goal", "60'", "away", "Mo Salah")] }), false);
});

test("Elfmeter-Tor und verschossener Elfmeter", () => {
  const i = base({
    home: { name: "England", score: 2 },
    away: { name: "Kroatien", score: 1 },
    halfTime: [1, 0],
    events: [ev("goal", "24'", "home", "Morgan Rogers"), ev("goal", "59'", "away", "Petar Sučić"), ev("penalty", "64'", "home", "Harry Kane"), ev("pen-miss", "70'", "away", "Andrej Kramarić")],
  });
  const [de, hr] = both(i);
  assert.match(de, /Kane \(64' Elfmeter\)|Elfmeter, England/);
  assert.match(de, /Elfmeter vergab Andrej Kramarić \(70', Kroatien\)|einen Elfmeter vergab/);
  assert.match(hr, /Kane \(64' jedanaesterac\)|jedanaesterac, England/);
  assert.match(hr, /jedanaesterac nije iskoristio Andrej Kramarić/i);
});

test("Rote Karte wird benannt, Gelb nur als Summe laut Teamstatistik", () => {
  const i = base({
    home: { name: "Kroatien", score: 1 },
    away: { name: "Spanien", score: 2 },
    halfTime: [1, 0],
    events: [
      ev("goal", "17'", "home", "Ivan Perišić"),
      ev("yellow", "30'", "home", "Luka Modrić"),
      ev("yellow", "40'", "home", "Josip Stanišić"),
      ev("goal", "61'", "away", "Mikel Merino"),
      ev("yellow", "66'", "away", "Rodri"),
      ev("red", "79'", "home", "Ivan Perišić"),
      ev("goal", "88'", "away", "Mikel Merino"),
      ev("yellow", "90'", "away", "Pedri"),
    ],
    cards: { yellow: [2, 2], red: [1, 0] },
  });
  const [de, hr] = both(i);
  assert.match(de, /Rote Karte[^.]*Ivan Perišić \(79', Kroatien\)|Rot vom Platz gestellt wurde Ivan Perišić \(79', Kroatien\)/);
  assert.match(de, /Gelb[^.]*Kroatien 2, Spanien 2/);
  assert.match(hr, /Crveni karton dobio je Ivan Perišić \(79', Kroatien\)/);
  assert.match(hr, /Žutih kartona: Kroatien 2, Spanien 2/);
  // derselbe Spieler zweimal: Minuten werden zusammengefasst
  assert.match(de, /Mikel Merino \(61', 88'\)|61' Mikel Merino \(Spanien\), 88' Mikel Merino/);
});

test("Gelb-Rot: Liste und Statistik weichen ab → keine Gelb-Summe, aber die Rote Karte wird genannt", () => {
  const i = base({
    events: [...base().events!, ev("yellow", "22'", "home", "Ivan Perišić"), ev("yellow", "65'", "home", "Luka Modrić"), ev("red", "79'", "home", "Ivan Perišić")],
    cards: { yellow: [1, 0], red: [1, 0] }, // ESPN zählt das zweite Gelb nur als Rot
  });
  const [de, hr] = both(i);
  assert.doesNotMatch(de, /Gelb/);
  assert.doesNotMatch(hr, /Žutih/);
  assert.match(de, /Rot|rot/);
  assert.match(hr, /Crveni karton/);
});

test("Gelbe Karten ohne Teamstatistik werden nicht behauptet", () => {
  const t = text(base({ events: [...base().events!, ev("yellow", "71'", "home", "Josip Stanišić")], cards: null }));
  assert.doesNotMatch(t, /Gelb|Stanišić/);
});

test("Elfmeterschießen: Verlängerung, Ergebnis des Schießens, keine Torschützen-Zeile", () => {
  const i = base({
    home: { name: "Schweiz", score: 0 },
    away: { name: "Kolumbien", score: 0 },
    halfTime: [0, 0],
    extraTime: true,
    pens: { score: [4, 3] },
    events: [],
  });
  const [de, hr] = both(i);
  assert.match(de, /nach Verlängerung/);
  assert.match(de, /Elfmeterschießen gewann Schweiz \(4:3\)/);
  assert.match(hr, /nakon produžetaka/);
  assert.match(hr, /jedanaesteraca završilo je 4:3/);
});

test("Elfmeterschießen ohne bekanntes Ergebnis: keine erfundene Zahl", () => {
  const t = text(base({ home: { name: "A", score: 1 }, away: { name: "B", score: 1 }, extraTime: true, pens: { score: null }, events: null, halfTime: null }));
  assert.match(t, /Elfmeterschießen/);
  assert.doesNotMatch(t, /\(\d+:\d+\)/);
});

test("Verlängerung ohne Elfmeterschießen", () => {
  const t = text(base({ home: { name: "Spanien", score: 1 }, away: { name: "Argentinien", score: 0 }, extraTime: true, events: [ev("goal", "106'", "home", "Ferran Torres")], halfTime: [0, 0] }));
  assert.match(t, /nach Verlängerung/);
  assert.match(t, /(Ferran Torres \(106'\)|106' Ferran Torres)/);
});

test("Länder mit Artikel (Akkusativ) im Deutschen", () => {
  const ts = new Set<string>();
  for (let n = 0; n < 40; n++) ts.add(text(base({ id: `x${n}`, home: { name: "Kroatien", score: 3 }, away: { name: "Niederlande", score: 0 }, events: null, halfTime: null })));
  assert.ok([...ts].every((t) => !/gegen Niederlande|besiegte Niederlande/.test(t)));
  assert.ok([...ts].some((t) => /gegen die Niederlande|besiegte die Niederlande/.test(t)));
});

test("Heimsieg, Auswärtssieg, Unentschieden: Ergebnis immer in Reihenfolge Heim:Gast", () => {
  for (let n = 0; n < 40; n++) {
    const away = text(base({ id: `a${n}`, home: { name: "Gorica", score: 0 }, away: { name: "Hajduk", score: 3 }, events: null, halfTime: null }));
    assert.match(away, /0:3/);
    assert.doesNotMatch(away, /3:0/);
    const hr = text(base({ id: `a${n}`, lang: "hr", home: { name: "Gorica", score: 0 }, away: { name: "Hajduk", score: 3 }, events: null, halfTime: null }));
    assert.match(hr, /0:3/);
    assert.doesNotMatch(hr, /3:0/);
  }
});

test("Live: aktueller Stand mit Minute, Halbzeit und bisherigen Toren", () => {
  const live = base({ state: "in", halfTime: null, clock: "67'", home: { name: "Kroatien", score: 1 }, away: { name: "Tschechien", score: 0 }, events: [ev("goal", "2'", "home", "Ivan Perišić")] });
  const [de, hr] = both(live);
  assert.match(de, /67/);
  assert.match(de, /1:0/);
  assert.match(de, /(Perišić \(2'\)|2' Ivan Perišić)/);
  assert.match(de, /Kroatien führt/);
  assert.match(hr, /67\. minut/);
  assert.match(hr, /vodi Hrvatska|vodi Kroatien/);
  const ht = text({ ...live, clock: null, halftime: true });
  assert.match(ht, /Halbzeit/);
  const noClock = text({ ...live, clock: null });
  assert.match(noClock, /läuft/);
  const draw = text({ ...live, home: { name: "A", score: 1 }, away: { name: "B", score: 1 }, events: [ev("goal", "2'", "home", "X"), ev("goal", "50'", "away", "Y")] });
  assert.match(draw, /unentschieden/);
  assert.equal(buildMatchReport(live)!.live, true);
  assert.equal(buildMatchReport(base())!.live, false);
});

test("Live: Torliste hinkt dem Stand hinterher → Tore werden nicht genannt, Stand bleibt konsistent", () => {
  const t = text(base({ state: "in", halfTime: null, clock: "30'", home: { name: "A", score: 2 }, away: { name: "B", score: 0 }, events: [ev("goal", "10'", "home", "Spieler Eins")] }));
  assert.match(t, /2:0/);
  assert.doesNotMatch(t, /Spieler Eins/);
});

test("Kroaten im Einsatz (Vereinsspiel)", () => {
  const i = base({
    home: { name: "Hoffenheim", score: 1 },
    away: { name: "Bayern", score: 1 },
    halfTime: null,
    events: [ev("goal", "10'", "home", "Andrej Kramarić"), ev("goal", "70'", "away", "Harry Kane")],
    croats: [
      { name: "Andrej Kramarić", side: "home", role: "start", subbedOff: true },
      { name: "Ivan Perišić", side: "away", role: "sub" },
    ],
  });
  const [de, hr] = both(i);
  assert.match(de, /Kroaten im Einsatz|Aus kroatischer Sicht/);
  assert.match(de, /Andrej Kramarić \(Hoffenheim, Startelf, ausgewechselt\)/);
  assert.match(de, /Ivan Perišić \(Bayern, eingewechselt\)/);
  assert.match(hr, /Hrvati u igri: Andrej Kramarić \(Hoffenheim, početna postava, izašao\), Ivan Perišić \(Bayern, ušao s klupe\)/);
});

test("Tabellenwirkung: mit Plätzen, ohne Plätze bei Punktgleichheit", () => {
  const t = {
    league: "SuperSport HNL",
    home: { points: 34, pointsBefore: 31, rank: 2, rankBefore: 3 },
    away: { points: 23, pointsBefore: 23, rank: 3, rankBefore: 2 },
  };
  const [de, hr] = both({ table: t, events: null, halfTime: null });
  assert.match(de, /Tabelle \(SuperSport HNL\)/);
  assert.match(de, /Kroatien (31 → 34 Punkte \(Platz 3 → 2\)|steht nun bei 34 Punkten auf Platz 2 \(vorher 31, Platz 3\))/);
  assert.match(hr, /na 2\. mjestu s 34 boda \(prije utakmice: 3\. mjesto, 31 bod\)/);
  const tie = { ...t, home: { ...t.home, rank: null, rankBefore: null } };
  const [de2, hr2] = both({ table: tie, events: null, halfTime: null });
  assert.doesNotMatch(de2.split("Tabelle")[1].split(";")[0], /Platz/);
  assert.doesNotMatch(hr2.split("Tablica")[1].split(";")[0], /mjest/);
});

test("Dativ: 'bei 35 Punkten', 'bei 1 Punkt'", () => {
  assert.equal(dePts(35), "35 Punkte");
  assert.equal(dePts(35, true), "35 Punkten");
  assert.equal(dePts(1), "1 Punkt");
  assert.equal(dePts(1, true), "1 Punkt");
  assert.equal(dePts(0, true), "0 Punkten");
  const texts: string[] = [];
  for (let n = 0; n < 40; n++) {
    texts.push(text(base({ id: `p${n}`, events: null, halfTime: null, table: { league: "SuperSport HNL", home: { points: 35, pointsBefore: 32, rank: 1, rankBefore: 2 }, away: { points: 1, pointsBefore: 1, rank: 10, rankBefore: 10 } } })));
  }
  assert.ok(texts.some((t) => /steht nun bei 35 Punkten/.test(t)), texts[0]);
  assert.ok(texts.every((t) => !/bei 35 Punkte(?!n)/.test(t)));
  assert.ok(texts.every((t) => !/bei 1 Punkte/.test(t)));
});

test("unveränderter Tabellenplatz: bleibt auf Platz / ostaje na n. mjestu", () => {
  const t = {
    league: "SuperSport HNL",
    home: { points: 14, pointsBefore: 11, rank: 9, rankBefore: 9 },
    away: { points: 19, pointsBefore: 19, rank: 7, rankBefore: 7 },
  };
  const textsDe: string[] = [];
  const textsHr: string[] = [];
  for (let n = 0; n < 40; n++) {
    textsDe.push(text(base({ id: `rk${n}`, events: null, halfTime: null, table: t })));
    textsHr.push(text(base({ id: `rk${n}`, lang: "hr", events: null, halfTime: null, table: t })));
  }
  assert.ok(textsDe.every((x) => /bleibt auf Platz 9/.test(x)), textsDe[0]);
  assert.ok(textsDe.every((x) => /bleibt auf Platz 7/.test(x)), textsDe[0]);
  assert.ok(textsDe.every((x) => !/Platz 9 → 9/.test(x)));
  assert.ok(textsHr.every((x) => /ostaje na 9\. mjestu/.test(x)), textsHr[0]);
  assert.ok(textsHr.every((x) => /ostaje na 7\. mjestu/.test(x)), textsHr[0]);
  assert.ok(textsHr.every((x) => !/9\. mjesto/.test(x)));
});

test("HR: Mehrzahl von bod/gol/karton regelkonform", () => {
  const f = (n: number) => hrPlural(n, "bod", "boda", "bodova");
  assert.deepEqual([1, 2, 3, 4, 5, 11, 12, 14, 15, 21, 22, 25, 31, 101, 111].map(f), [
    "bod", "boda", "boda", "boda", "bodova", "bodova", "bodova", "bodova", "bodova", "bod", "boda", "bodova", "bod", "bod", "bodova",
  ]);
  const t = text(base({ lang: "hr", events: null, halfTime: null, table: { league: "SuperSport HNL", home: { points: 21, pointsBefore: 18, rank: 4, rankBefore: 5 }, away: { points: 12, pointsBefore: 12, rank: 8, rankBefore: 8 } } }));
  assert.match(t, /s 21 bod /);
  assert.match(t, /18 bodova/);
  assert.match(t, /s 12 bodova/);
});

test("HR: Namen bleiben im Nominativ (keine halb gebeugten Vereinsnamen), Ordinalzahlen mit Punkt", () => {
  for (let n = 0; n < 60; n++) {
    const t = text(base({ id: `h${n}`, lang: "hr", home: { name: "Dinamo Zagreb", score: 2 }, away: { name: "Osijek", score: 1 }, events: null, halfTime: [1, 0] }));
    assert.ok(t.includes("Dinamo Zagreb") && t.includes("Osijek"));
    assert.doesNotMatch(t, /Dinama|Osijeka|Osijeku|Osijekom/);
  }
  const live = text(base({ state: "in", lang: "hr", clock: "45+2'", home: { name: "Dinamo Zagreb", score: 0 }, away: { name: "Osijek", score: 1 }, events: [ev("goal", "30'", "away", "Test")], halfTime: null }));
  assert.match(live, /45\+2\. minut/);
  assert.match(live, /vodi Osijek/);
});

test("keine Wertungen, kein Wien/Vienna, keine Platzhalter in den Texten", () => {
  const banned = /super|stark|verdient|glücklich|dominan|schwach|souverän|nadmoćn|zasluž|sjajn|Wien|Vienna|undefined|NaN|\?\?|null/i;
  for (let n = 0; n < 200; n++) {
    for (const lang of ["de", "hr"] as const) {
      const t = text(base({ id: `b${n}`, lang, cards: { yellow: [0, 0], red: [0, 0] } }));
      assert.doesNotMatch(t, banned, t);
    }
  }
});

test("Minuten sortieren inkl. Nachspielzeit", () => {
  assert.ok(minuteValue("45+2'") > minuteValue("45'"));
  assert.ok(minuteValue("45+2'") < minuteValue("46'"));
  assert.equal(minuteValue("?"), 999);
  const t = text(base({ events: [ev("goal", "87'", "home", "Lovro Majer"), ev("goal", "2'", "home", "Ivan Perišić"), ev("goal", "45+1'", "away", "Adam Hlozek")] }));
  const order = [t.indexOf("Perišić"), t.indexOf("Hlozek"), t.indexOf("Majer")];
  assert.ok(order.every((x) => x >= 0));
});

/* ---------- ESPN-Auswertung (Struktur wie im echten Spielbericht) ---------- */

const comp = (homeAway: string, id: string, score: string, ls: string[], so?: number) => ({
  homeAway,
  score,
  team: { id },
  linescores: ls.map((displayValue) => ({ displayValue })),
  ...(so != null ? { shootoutScore: so } : {}),
});
const sum = (detail: string, name: string, h: ReturnType<typeof comp>, a: ReturnType<typeof comp>, stats?: Array<[string, string, string]>) => ({
  header: { competitions: [{ competitors: [h, a], status: { type: { shortDetail: detail, name } } }] },
  boxscore: {
    teams: [
      { team: { id: h.team.id }, statistics: (stats ?? []).map(([n, hv]) => ({ name: n, displayValue: hv })) },
      { team: { id: a.team.id }, statistics: (stats ?? []).map(([n, , av]) => ({ name: n, displayValue: av })) },
    ],
  },
});

test("espnExtra: Halbzeitstand aus den Periodenwerten (Kroatien–Tschechien 2:1, 1:1 zur Pause)", () => {
  const x = espnExtra(sum("FT", "STATUS_FULL_TIME", comp("home", "477", "2", ["1", "1"]), comp("away", "450", "1", ["0", "1"])), "post");
  assert.deepEqual(x.halfTime, [1, 0]);
  const y = espnExtra(sum("FT", "STATUS_FULL_TIME", comp("home", "477", "2", ["1", "1"]), comp("away", "450", "1", ["1", "0"])), "post");
  assert.deepEqual(y.halfTime, [1, 1]);
  assert.equal(x.extraTime, false);
  assert.equal(x.pens, null);
});

test("espnExtra: Perioden passen nicht zum Endstand → kein Halbzeitstand; Live → keiner", () => {
  assert.equal(espnExtra(sum("FT", "STATUS_FULL_TIME", comp("home", "1", "3", ["1", "1"]), comp("away", "2", "0", ["0", "0"])), "post").halfTime, null);
  assert.equal(espnExtra(sum("FT", "STATUS_FULL_TIME", comp("home", "1", "1", ["1"]), comp("away", "2", "0", ["0"])), "post").halfTime, null);
  assert.equal(espnExtra(sum("67'", "STATUS_SECOND_HALF", comp("home", "1", "1", ["1", "0"]), comp("away", "2", "0", ["0", "0"])), "in").halfTime, null);
});

test("espnExtra: Verlängerung und Elfmeterschießen (Schweiz–Kolumbien 0:0, 4:3 i. E.)", () => {
  const x = espnExtra(sum("FT-Pens", "STATUS_FINAL_PEN", comp("home", "475", "0", ["0", "0", "0", "0", "4"], 4), comp("away", "208", "0", ["0", "0", "0", "0", "3"], 3)), "post");
  assert.equal(x.extraTime, true);
  assert.deepEqual(x.pens, { score: [4, 3] });
  assert.deepEqual(x.halfTime, [0, 0]);
  const aet = espnExtra(sum("AET", "STATUS_FINAL_AET", comp("home", "164", "1", ["0", "0", "0", "1"]), comp("away", "202", "0", ["0", "0", "0", "0"])), "post");
  assert.equal(aet.extraTime, true);
  assert.equal(aet.pens, null);
});

test("espnExtra: Kartensummen aus der Teamstatistik", () => {
  const x = espnExtra(sum("FT", "STATUS_FULL_TIME", comp("home", "164", "1", ["0", "1"]), comp("away", "202", "0", ["0", "0"]), [["yellowCards", "0", "4"], ["redCards", "0", "1"]]), "post");
  assert.deepEqual(x.cards, { yellow: [0, 4], red: [0, 1] });
  assert.equal(espnExtra(sum("FT", "STATUS_FULL_TIME", comp("home", "1", "1", ["0", "1"]), comp("away", "2", "0", ["0", "0"])), "post").cards, null);
});
