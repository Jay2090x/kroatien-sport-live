/**
 * Regressionstests 10.12.2026:
 *  1. /kalender: „Nächste Termine“ zeigte Termine 2027 ohne Jahr („Sa., 12. Juni, 20:45“) → Datencheck wertete sie als 2026 (vergangen).
 *  2. Handball-EM Frauen Kroatien – Niederlande 08.12.2026: Endstand 23:38 fehlte.
 *  3. Musik & Film: Ticket-Verkaufsseite „Tickets für Grše, 30. Dezember 2026 — Aquapark Shhhuma, Velika“ (KarloBag.eu).
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { formatKickoff, formatKickoffWithYear } from "../src/lib/time.ts";
import { upcomingEvents } from "../src/lib/fan/calendars.ts";
import { isTicketSaleTitle, classifyPage } from "../src/lib/news-filter/page-type.ts";
import { TOURNAMENTS } from "../src/lib/sport-meta.ts";
import * as verifyParse from "../scripts/verify/parse.mjs";
const { parseKickoffText } = verifyParse as unknown as {
  parseKickoffText: (txt: string, lang: "de" | "hr", ref?: Date) => { day: number; month: number; year: number | null; hh: number; mm: number; date: Date } | null;
};

describe("Kalender: Jahr in „Nächste Termine“", () => {
  test("formatKickoffWithYear zeigt das Jahr (DE/HR)", () => {
    assert.equal(formatKickoffWithYear("2027-06-12T18:45:00Z", "de"), "Sa., 12. Juni 2027, 20:45");
    assert.equal(formatKickoffWithYear("2027-06-12T18:45:00Z", "hr"), "sub, 12. lip 2027. 20:45");
    assert.equal(formatKickoffWithYear("2026-12-17T20:00:00Z", "de"), "Do., 17. Dez. 2026, 21:00");
    // bisheriges Format ohne Jahr bleibt für andere Stellen unverändert
    assert.equal(formatKickoff("2027-06-12T18:45:00Z", "de"), "Sa., 12. Juni, 20:45");
  });

  test("upcomingEvents: nur ab jetzt, chronologisch, höchstens 5", () => {
    const now = Date.parse("2026-12-10T21:00:00Z");
    const ev = (start: string) => ({ start });
    const list = [
      ev("2027-09-24T18:45:00Z"),
      ev("2026-11-15T19:45:00Z"), // vergangen
      ev("2027-06-15T18:45:00Z"),
      ev("kaputt"), // ungültig
      ev("2027-03-27T19:45:00Z"),
      ev("2026-12-17T20:00:00Z"),
      ev("2027-06-12T18:45:00Z"),
      ev("2027-03-30T18:45:00Z"),
    ];
    assert.deepEqual(
      upcomingEvents(list, now).map((e) => e.start),
      ["2026-12-17T20:00:00Z", "2027-03-27T19:45:00Z", "2027-03-30T18:45:00Z", "2027-06-12T18:45:00Z", "2027-06-15T18:45:00Z"]
    );
  });

  test("verify-Parser: angegebenes Jahr wird genommen (DE/HR), ohne Jahr weiter nächstliegendes", () => {
    const ref = new Date("2026-12-10T21:00:00Z");
    const de = parseKickoffText("Sa., 12. Juni 2027, 20:45", "de", ref);
    assert.ok(de);
    assert.equal(de?.year, 2027);
    assert.equal(de?.date.toISOString(), "2027-06-12T18:45:00.000Z");
    const hr = parseKickoffText("sub, 12. lip 2027. 20:45", "hr", ref);
    assert.ok(hr);
    assert.equal(hr?.year, 2027);
    assert.equal(hr?.date.toISOString(), "2027-06-12T18:45:00.000Z");
    assert.equal(parseKickoffText("Fr., 24. Sept. 2027, 20:45", "de", ref)?.date.toISOString(), "2027-09-24T18:45:00.000Z");
    // ohne Jahr: bisheriges Verhalten (nächstliegendes Jahr)
    const old = parseKickoffText("Sa., 12. Juni, 20:45", "de", ref);
    assert.ok(old);
    assert.equal(old?.year, null);
    assert.equal(old?.date.toISOString(), "2026-06-12T18:45:00.000Z");
    assert.equal(parseKickoffText("Do., 27. März, 20:45", "de", ref)?.date.toISOString(), "2027-03-27T19:45:00.000Z");
  });
});

describe("Handball-EM Frauen: Kroatien – Niederlande 08.12.2026", () => {
  test("Endstand 23:38 (EHF-Spielbericht Nr. 23, HRT) eingetragen", () => {
    const t = TOURNAMENTS.find((x) => x.title === "Handball-EM der Frauen 2026");
    const g = t?.games.find((x) => x.start === "2026-12-08T19:30:00Z" && x.home === "Kroatien" && x.away === "Niederlande");
    assert.equal(g?.score, "23:38");
  });
});

describe("Ticket-Verkaufsseiten", () => {
  const sales = [
    "Tickets für Grše, 30. Dezember 2026 — Aquapark Shhhuma, Velika",
    "Ulaznice za Grše, 30. prosinca 2026. — Aquapark Shhhuma, Velika",
    "Tickets für Hajduk Split gegen FC Nordsjaelland: Preise, Spielinfos, Last-Minute-Angebote",
    "FC Midtjylland gegen Hajduk Split: Tickets, Preise, Spielinfos und Last-Minute-Angebote zur Conference League",
    "Eintrittskarten für Severina in der Arena Zagreb",
  ];
  const news = [
    "Krenula prodaja ulaznica za koncert J. Lo u Zagrebu. Ostale su samo najskuplje",
    "Kreće redovna prodaja ulaznica za koncert Jennifer Lopez u Zagrebu",
    "ANKETA Jeste li uspjeli kupiti ulaznice za koncert Jennifer Lopez u Zagrebu?",
    "Ulaznice planule u sat vremena: Thompson rasprodao koncert",
    "Nick Cave Šibenik 2027 - Drittes Konzert und Tickets",
    "Baby Lasagna najavio prvu australsku turneju, pola ulaznica prodano u 24 sata",
    "Bijelo dugme ove subote nastupa u Splitu, ulaz na koncert je besplatan",
    "Karte für das Spiel Kroatien – Spanien ab Montag erhältlich",
  ];
  test("Verkaufsseiten werden erkannt", () => {
    for (const t of sales) {
      assert.equal(isTicketSaleTitle(t), true, t);
      assert.equal(classifyPage({ title: t }), "ticket_page", t);
    }
  });
  test("echte Meldungen über Tickets bleiben", () => {
    for (const t of news) assert.equal(isTicketSaleTitle(t), false, t);
  });
});
