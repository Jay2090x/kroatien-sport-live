/**
 * Parser für „Demnächst“/„Uskoro“ in verify:all.
 * Live 06.12.2026: Endstand 18:26 (Handball Tschechien – Kroatien) unter „Zuletzt“
 * wurde als Uhrzeit unter Demnächst gewertet → 2 FAIL + 2 WARN.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { parseUpcoming } from "../scripts/verify/parse.mjs";

const NOW = new Date("2026-12-06T21:30:00+01:00");

/** Tokenfolge wie auf der Startseite am 06.12.2026 (DE): Demnächst, dann Zuletzt mit 18:26. */
const DE_HOME = [
  "Demnächst",
  "Morgen · Montag, 7. Dezember",
  "00:00",
  "🏀",
  "Mario Hezonja (Cleveland Cavaliers)",
  "·",
  "Cleveland Cavaliers – Orlando Magic",
  "NBA",
  "Dienstag, 8. Dezember",
  "20:30",
  "🤾",
  "Kroatien",
  "·",
  "Kroatien – Niederlande",
  "Handball-EM der Frauen 2026 · Gruppe D, Brno",
  "Zuletzt",
  "Heute · Sonntag, 6. Dezember",
  "18:00",
  "🤾",
  "Kroatien",
  "·",
  "Tschechien – Kroatien",
  "Handball-EM der Frauen 2026 · Gruppe D, Brno",
  "S",
  "18:26",
  "12:35",
  "🎾",
  "Lucija Ćirić Bagarić / Angelica Moratelli (ITA)",
  "·",
  "Madeleine Brooks (GBR) / Dalayna Hewitt (USA)",
  "Open Angers Loire Trélazé · Doppel · Finale",
  "S",
  "Sieg · 7:6 (10:8), 6:7 (5:7), [10:7]",
  "Schlagzeilen",
];

const HR_HOME = [
  "Uskoro",
  "Sutra · ponedjeljak, 7. prosinca",
  "00:00",
  "🏀",
  "Mario Hezonja (Cleveland Cavaliers)",
  "·",
  "Cleveland Cavaliers – Orlando Magic",
  "NBA",
  "utorak, 8. prosinca",
  "20:30",
  "🤾",
  "Hrvatska",
  "·",
  "Hrvatska – Nizozemska",
  "Žensko rukometno EP 2026. · Skupina D, Brno",
  "Nedavno",
  "Danas · nedjelja, 6. prosinca",
  "18:00",
  "🤾",
  "Hrvatska",
  "·",
  "Češka – Hrvatska",
  "Žensko rukometno EP 2026. · Skupina D, Brno",
  "P",
  "18:26",
  "12:35",
  "🎾",
  "Lucija Ćirić Bagarić / Angelica Moratelli (ITA)",
  "Schlagzeilen",
];

describe("parseUpcoming: Endstand vs. Uhrzeit", () => {
  test("Startseite DE: 18:26 unter Zuletzt ist kein Demnächst-Termin (live 06.12.2026)", () => {
    const items = parseUpcoming(DE_HOME, "de", NOW);
    assert.ok(items);
    assert.equal(items.length, 2, JSON.stringify(items, null, 2));
    assert.ok(items.every((x) => x.time !== "18:26"), "18:26 darf nicht als Uhrzeit gelten");
    assert.ok(items.every((x) => !/Tschechien/.test(x.desc)), "beendetes Spiel darf nicht unter Demnächst stehen");
    assert.equal(items[0].time, "00:00");
    assert.match(items[0].desc, /Hezonja/);
    assert.equal(items[1].time, "20:30");
    assert.match(items[1].desc, /Niederlande/);
  });

  test("Startseite HR: 18:26 unter Nedavno ist kein Uskoro-Termin", () => {
    const items = parseUpcoming(HR_HOME, "hr", NOW);
    assert.ok(items);
    assert.equal(items.length, 2, JSON.stringify(items, null, 2));
    assert.ok(items.every((x) => x.time !== "18:26"));
    assert.ok(items.every((x) => !/Češka/.test(x.desc)));
  });

  test("Endstand 18:26 direkt nach S/P zählt auch ohne Zuletzt-Überschrift nicht als Uhrzeit", () => {
    const tokens = [
      "Demnächst",
      "Heute · Sonntag, 6. Dezember",
      "18:00",
      "🤾",
      "Tschechien – Kroatien",
      "S",
      "18:26",
      "Ergebnisse",
    ];
    const items = parseUpcoming(tokens, "de", NOW);
    assert.ok(items);
    // 18:00 hat Ausgang S → wird als Ergebnis verworfen; 18:26 nach S ist kein neuer Termin
    assert.equal(items.length, 0, JSON.stringify(items, null, 2));
  });
});
