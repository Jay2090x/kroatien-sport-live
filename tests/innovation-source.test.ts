/**
 * Regressionstest: „Kroatien innovativ“ darf keine Schlagzeilen aus unzuverlässigen Aggregatoren zeigen
 * (live 15.12.2026: Vietnam.vn „Vietnam und Kroatien fördern die Zusammenarbeit …“ auf /kroatien-innovativ).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickInnovation, type InnoItem } from "../src/lib/sources/innovation";

const now = Date.parse("2026-12-15T09:00:00+01:00");
const item = (title: string, source: string, publishedAt: string, lang: "de" | "hr" = "de"): InnoItem => ({
  title,
  url: `https://example.org/${encodeURIComponent(title)}`,
  source,
  publishedAt,
  lang,
});

test("Innovation: unzuverlässige Quelle Vietnam.vn wird nicht angezeigt", () => {
  const pool = [
    item("Vietnam und Kroatien fördern die Zusammenarbeit in den Bereichen Wirtschaft, Handel und Investitionen.", "Vietnam.vn", "2026-12-11T10:00:00.000Z"),
    item("Infobip überschreitet die Marke von 20 Milliarden RCS-Geschäftsmeldungen", "Yahoo! Finanzen Deutschland", "2026-12-10T10:00:00.000Z"),
  ];
  const out = pickInnovation(pool, { lang: "de", now });
  assert.deepEqual(out.map((n) => n.source), ["Yahoo! Finanzen Deutschland"]);
});

test("Innovation: seriöse Quellen bleiben erhalten", () => {
  const pool = [
    item("Umjetna inteligencija razvija se i koristi u 57 hrvatskih gradova i općina", "Bug.hr", "2026-12-15T06:00:00.000Z", "hr"),
    item("Infobip predstavio novu platformu za korisničku podršku", "Netokracija", "2026-12-14T06:00:00.000Z", "hr"),
  ];
  const out = pickInnovation(pool, { lang: "hr", now });
  assert.equal(out.length, 2);
});
