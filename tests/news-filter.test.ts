/**
 * Regressionstests für den News-Filter. Jeder frühere Live-Fehler aus der Git-Historie (Okt.–Dez. 2026) ist ein Fall;
 * die Commit-Kürzel stehen dahinter. Ausführen: npm test
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  screenHeadline,
  classifyPage,
  spamScore,
  isSpam,
  checkLanguage,
  withoutAmbiguousNames,
  diversifyStories,
  dropRehashes,
  isRehash,
  mentionsVienna,
  titleDateTooOld,
  nearDuplicate,
  titleSig,
  sourceTier,
} from "../src/lib/news-filter";
import { GOOGLE_FEEDS, loadGoogle, loadHrt, pickNews, dedupeNews, scoreHeadline, type NewsItem } from "../src/lib/sources/news";

const PUB = "2026-12-06T12:00:00.000Z";
const screen = (title: string, source = "", extra: Partial<Parameters<typeof screenHeadline>[0]> = {}) =>
  screenHeadline({ title, source, publishedAt: PUB, feedLang: "de", ...extra });
const rejected = (title: string, source = "", extra = {}) => {
  const r = screen(title, source, extra);
  return r.ok ? null : r.reason;
};

describe("Seitentyp: Liveticker und Ticker-Ereignisse", () => {
  const cases: Array<[string, string, string, string]> = [
    ["BILD-Ticker, 21.10. (c5f71a5)", "Kroatien gegen Spanien Liveticker - Nations League 2026/27", "BILD", "page:liveticker"],
    ["Sky 'LIVE: A – B' (55b7838)", "LIVE: Dinamo Zagreb – Bayer 04 Leverkusen", "Sky Sport Austria", "page:liveticker"],
    ["Sky 'LIVE: A – B' (55b7838)", "LIVE: Hajduk Split – St. Truidense", "Sky Sport Austria", "page:liveticker"],
    ["Sky Ticker-Ereignis (919119a)", "Tor – 1:0 Petar Sucic (57./Elfmeter) | INT-STU", "Sky Sport Austria", "page:ticker_event"],
    ["sport.de Liveticker mit Ergebnis", "Liveticker Atlanta Hawks - Indiana Pacers 119:127 | 7. Spielwoche, NBA 2026/2027", "sport.de", "page:liveticker"],
    ["HR 'Uživo: A – B'", "Uživo: Dinamo – Osijek", "Index.hr", "page:liveticker"],
  ];
  for (const [why, title, source, reason] of cases)
    test(`${why}: ${title}`, () => assert.equal(rejected(title, source), reason));
});

describe("Seitentyp: TV-Programm und Service", () => {
  const cases: Array<[string, string, string, string]> = [
    ["tele.at Programmzeitschrift (55b7838)", "Handball Damen Europameisterschaft 2026: Österreich - Kroatien", "tele.at", "page:tv_listing"],
    ["FR 'Wo läuft' (328680a)", "Dinamo Zagreb gegen Bayer 04 Leverkusen live im TV und Stream: Hier sehen Sie die Europa League", "Frankfurter Rundschau", "page:service_howto_watch"],
    ["ZDF Livestream-Seite (bbfb01c)", "Frauenhandball-EM: Kroatien - Niederlande, 8. Dezember live", "ZDF", "page:broadcast_page"],
    ["'heute im TV am' (d697f4c)", "Fußball heute im TV am Donnerstag, 26.11.: Leverkusen fordert Dinamo Zagreb", "FR", "page:tv_listing"],
    ["Anstoß/TV-Übertragung (e87d139)", "Gorica gegen Dinamo: Anstoß und TV-Übertragung auf HRT 2", "KarloBag.eu", "page:tv_listing"],
    ["WDR-Termineintrag (40383f1)", "26.11. — UEFA Europa League: Dinamo Zagreb — Bayer 04 Leverkusen", "WDR", "page:tv_listing"],
    ["'(zeitversetzt)' sport.ORF.at 06.12.", "Handball-EM der Damen 2026: Tschechien - Kroatien (zeitversetzt)", "sport.ORF.at", "page:tv_listing"],
    ["Programmeintrag 'A - B, Highlights' 05.12.", "Handball Damen EM 2026: Österreich - Kroatien, Highlights", "sport.ORF.at", "page:tv_listing"],
    ["Begegnungs-Überschrift ohne Aussage", "Handball-EM der Damen 2026: Österreich - Kroatien", "sport.ORF.at", "page:fixture_page"],
  ];
  for (const [why, title, source, reason] of cases)
    test(`${why}: ${title}`, () => assert.equal(rejected(title, source), reason));
});

describe("Seitentyp: Livestream-/Übertragungs-/Relive-Seiten der Sender", () => {
  const cases: Array<[string, string, string]> = [
    ["ZDF Livestream-Seite 14.12. (live auf /, /news, /sport)", "Handball-EM 2026 der Frauen: Hauptrunde, Kroatien - Deutschland, 15. Dezember", "ZDF"],
    ["ZDF ohne Komma vor dem Datum", "Handball-EM 2026 der Frauen: Ungarn - Dänemark 14. Dezember live", "ZDF"],
    ["ZDF Runde + live ohne Datum", "Handball-EM 2026 der Frauen: Hauptrunde, Montenegro - Norwegen live", "ZDF"],
    ["ZDF Runde + Datum + live", "Handball-EM 2026 der Frauen: Hauptrunde, Niederlande - Deutschland, 16. Dezember live", "ZDF"],
    ["ZDF 'live:' + 'im Stream'", "Handball-EM der Frauen 2026 live: Kroatien - Niederlande im Stream", "ZDF"],
    ["ZDF 'im Relive'", "Handball-EM der Frauen 2026: Frankreich - Polen im Relive", "ZDF"],
    ["ZDF 'live:' + 'im Relive'", "Handball-EM der Frauen 2026 live: Slowakei – Serbien im Relive", "ZDF"],
    ["ZDF 'relive:'", "Handball-EM der Frauen 2026 relive: Schweden - Deutschland", "ZDF"],
    ["ZDF 'im Relive:'", "Handball-EM der Frauen 2026 im Relive: Ungarn - Montenegro", "ZDF"],
    ["ZDF relive Nations League", "Nations League der Frauen: Frankreich - Deutschland relive", "ZDF"],
    ["ZDF ohne Doppelpunkt '<Wettbewerb>, <Runde> - A - B relive'", "DFB-Pokal, Achtelfinale - Bayer 04 Leverkusen - RB Leipzig relive", "ZDF"],
  ];
  for (const [why, title, source] of cases)
    test(`${why}: ${title}`, () => assert.equal(rejected(title, source), "page:broadcast_page"));
  test("echte Meldungen mit Runde, Datum, 'live' oder ' - ' bleiben", () => {
    for (const [title, source] of [
      ["Handball-EM: Slowenien feiert Auftaktsieg gegen Island", "ZDF"],
      ["Handball-EM: Umkämpftes Remis zwischen Kroatien und Polen", "ZDF"],
      ["Handball-EM: Schwedens Abwehrbollwerk hält gegen Kroatien", "ZDF"],
      ["Handball-EM: Niederlande mit zwei Punkten in Hauptrunde", "ZDF"],
      ["Handball-EM: ZDF überträgt zwei Hauptrundenspiele der DHB-Frauen", "ZDF Presseportal"],
      ["Davis Cup 2026 heute live: Alexander Zverev holt dritten Sieg - Deutschland schlägt Kroatien mit 3:1", "Joyn"],
      ["Napoli gegen Milan 1:1: Modrić leitet Pulisic-Tor ein", "KarloBag.eu"],
      ["Osijek - Varaždin 2:1: Leon entscheidet das Spiel der HNL", "KarloBag.eu"],
      ["Kroatiens Weg in die Hauptrunde der Frauen-Handball-EM", "KarloBag.eu"],
      ["Champions League: Last-Minute-Beier: BVB dreht Spiel gegen Inter", "ZDF"],
    ] as Array<[string, string]>)
      assert.equal(rejected(title, source), null, title);
  });
});

describe("Seitentyp: Spielplan-, Ergebnis-, Tabellen-, Ticket-, Kader-, Vergleichs- und Podcast-Seiten", () => {
  const cases: Array<[string, string, string, string]> = [
    ["BILD Aufstellung (a915fb2)", "England gegen Kroatien Aufstellung - Nations League A Gruppe 3 2026/2027", "BILD", "page:squad_page"],
    ["sport.de Aufstellung (a915fb2)", "Aufstellung Kroatien - Deutschland 3:2 | November, U21 Testspiele 2026", "sport.de", "excluded-topic"],
    ["sport.de Aufstellung ohne U21-Wort", "Aufstellung Kroatien - Deutschland 3:2 | November, Testspiele 2026", "sport.de", "page:squad_page"],
    ["Goal.com Tickets (a915fb2)", "Tickets für Hajduk Split gegen FC Nordsjaelland: Preise, Spielinfos, Last-Minute-Angebote", "GOAL", "page:ticket_page"],
    ["Forza Football (a915fb2)", "Lokomotiva Zagreb - Rudeš, 1st HNL 2027, Croatia", "Forza Football", "page:data_site"],
    ["Forza-Muster auch bei anderer Quelle", "Lokomotiva Zagreb - Rudeš, 1st HNL 2027, Croatia", "Irgendein Portal", "page:result_page"],
    ["sport.de Kader (4295821)", "Hajduk Split - Fußball - Kader 2027/2028", "sport.de", "page:squad_page"],
    ["kicker.ch Position (4295821)", "Torhüter NK Varazdin | 1. HNL 2026/27", "kicker.ch", "page:squad_page"],
    ["LigaInsider Fantasy (55b7838)", "Wer punktet besser | Josip Stanišić VS Chris Führich", "LigaInsider", "page:comparison"],
    ["weltfussball Vergleich (fb50994)", "Hajduk Split - Sint-Truidense VV: Direkter Vergleich & Bilanz", "weltfussball.de", "page:data_site"],
    ["Direkter Vergleich auch bei anderer Quelle", "Hajduk Split - Sint-Truidense VV: Direkter Vergleich & Bilanz", "Portal XY", "page:comparison"],
    ["sportschau Ergebnisse (3938601)", "Fußball Nations League C Frauen: Kroatien gegen Gibraltar - Ergebnisse - 2. Gruppenspieltag - 2027", "sportschau.de", "page:result_page"],
    ["Howl.Link Podcast (4295821)", "Roberto Soldic kämpft wieder UFC, Max Holzer Statement und wieso nichts zu …", "Howl.Link", "unreliable-source"],
    ["Podcast-Verzeichnis anderer Name", "Roberto Soldic kämpft wieder UFC, Folge 112", "Spotify Podcasts", "page:podcast"],
    ["Podcast-Folge im Titel", "Handball-EM der Männer 2026 Staffel 1 Folge 48: Kroatien", "Joyn Österreich", "page:podcast"],
    ["Stub 'NK Osijek - NK Rudes' (ca7c986)", "NK Osijek - NK Rudes", "Soccer", "page:stub"],
    ["Stub 'A vs B - Wettbewerb' OneFootball", "HNK Hajduk Split vs NK Mladost Zdralovi - Hrvatski kup", "OneFootball", "page:stub"],
    ["Statistik-Datenseite", "Osasuna - Elche – Spielstand, Aufstellungen, Statistik, Bilanz und Tabelle im La Liga", "Tribuna.com", "page:stats_page"],
    ["Statistik-Datenseite 'Spielstatistik |'", "Spielstatistik | Kroatien - Spanien", "Kicker", "page:stats_page"],
  ];
  for (const [why, title, source, reason] of cases)
    test(`${why}: ${title}`, () => assert.equal(rejected(title, source), reason));
  test("URL-Muster bei direkten Links", () => {
    assert.equal(classifyPage({ title: "Hajduk Split gegen Rijeka", url: "https://example.com/hajduk/liveticker/12345" }), "liveticker");
    assert.equal(classifyPage({ title: "Dinamo Zagreb", url: "https://example.com/dinamo/kader/" }), "squad_page");
    assert.equal(classifyPage({ title: "Hajduk gegen Rijeka", url: "https://example.com/tickets/hajduk-rijeka" }), "ticket_page");
    assert.equal(classifyPage({ title: "Hajduk gegen Rijeka", url: "https://news.google.com/rss/articles/CBMi123" }), null);
  });
  test("echte Meldungen werden nicht als Seitentyp erkannt", () => {
    for (const t of [
      "Como vor Monza: Fabregas setzt auf die Stammspieler – Baturina und Milla fraglich",
      "Bayer Leverkusen gewinnt in Zagreb – Hoffenheim dreht Partie gegen Graz",
      "Dinamo übernimmt mit einem 7:0-Sieg gegen Osijek die Tabellenführung in der HNL.",
      "Luka Modrić: Vier Faktoren für seine Zukunft in Mailand",
      "Hezonja über seine Rolle bei den Cavs: „Statistiken sind egal“",
      "Dalić gibt die Aufstellungen für das Spiel gegen Irland bekannt",
      "Kroatiens Weg in die Hauptrunde der Frauen-Handball-EM",
      "Slaven Belupo gegen Hajduk: Vorschau auf den 16. Spieltag",
      "Österreich kommt in Gruppe L mit Kroatien",
      "Modrić im Podcast: Ich spiele weiter",
    ])
      assert.equal(classifyPage({ title: t, source: "KarloBag.eu" }), null, t);
  });
});

describe("Spam- und Clickbait-Score", () => {
  test("Stream-Köder und Sonderzeichen-Müll (b679c49, 468ef7e, 77fcc23)", () => {
    for (const t of [
      "^@+$^~![MAXSPORT!]HRT 2] … Nogomet Uživo Fudbal",
      "!$>[LIVE!#Ansehen]* Kroatien England Live",
      "Kroatien - England live stream kostenlos",
      "Hrvatska Engleska uživo prijenos gledati online",
    ])
      assert.ok(isSpam(t), t);
  });
  test("japanische/chinesische Quellnamen (468ef7e)", () => {
    assert.ok(isSpam("Dinamo Zagreb gegen Osijek", "日本取引所グループ"));
    assert.ok(isSpam("Dinamo Zagreb nächstes Spiel", "懂球帝"));
  });
  test("Clickbait wird erst mit mehreren Signalen verworfen", () => {
    assert.ok(isSpam("UNGLAUBLICH!!! Was DANN passiert, werden SIE NICHT GLAUBEN – SKANDAL um Modrić"));
    assert.ok(isSpam("MODRIĆ ENTHÜLLT DIE WAHRHEIT ÜBER MILAN SKANDAL"));
    assert.ok(isSpam("Nećete vjerovati što je Modrić napravio!! ŠOKANTNO"));
  });
  test("normale Schlagzeilen bleiben unter der Schwelle", () => {
    for (const t of [
      "Dinamo pobijedio Osijek s čak 7:0!",
      "Hrvatske rukometašice uvjerljivo svladale Češku!",
      "Sensation: Kroatien schlägt Spanien",
      "Bitter! ÖHB-Frauen verlieren Krimi gegen Kroatien",
      "Leko: Lijepo je biti prvi; Bessone: Sudac nas je uništio",
      "Luka Modrić und Franko Foda: Die Quali-Gegner zur Euro 2028!",
      "SuperSport HNL: Rudeš gegen Istra 1961 wird verschoben",
    ])
      assert.equal(spamScore(t).score < 3, true, `${t} → ${JSON.stringify(spamScore(t))}`);
  });
});

describe("Sprache: DE-/HR-Feed ohne fremdsprachige Titel", () => {
  test("Italienisch ohne Spracherkennung (fb50994: OneFootball)", () => {
    const r = screen("Chivu: Sucic rigorista, ecco quando abbiamo voluto guardare", "OneFootball");
    assert.equal(r.ok, false);
    assert.equal(rejected("INTER, LA DOMANDA DELLE DOMANDE È ANCORA SENZA RISPOSTA. SUCIC, È ARRIVATO IL MOMENTO DI CAPIRE", "OneFootball") !== null, true);
  });
  test("Indonesisch (240f63b, fb50994)", () => {
    assert.equal(rejected("Leverkusen trifft erstmals auf Dinamo Zagreb dan ehrt Kroaten-Legenden", "SuaraGarut.ID"), "unreliable-source");
    assert.deepEqual(checkLanguage("Dinamo Zagreb yang menang dengan skor 2-0 untuk Sucic", "de"), { ok: false, reason: "foreign" });
  });
  test("Spanisch/Französisch/Portugiesisch/Niederländisch", () => {
    assert.equal(checkLanguage("El Dinamo de Zagreb gana con goles de Sucic para los aficionados", "de").ok, false);
    assert.equal(checkLanguage("Les Croates gagnent avec un but de Modrić dans les arrêts", "de").ok, false);
    assert.equal(checkLanguage("O Dinamo ganhou o jogo com um golo de Sucic não é", "de").ok, false);
    assert.equal(checkLanguage("Kroatië wint het duel van Spanje met een goal van Modrić", "de").ok, false);
  });
  test("Englisch wird verworfen", () => {
    assert.equal(rejected("Luka Modric will extend his stay at Milan after the season", "ESPN"), "english");
  });
  test("deutsche Titel mit kroatischen Namen bleiben DE (48847d6)", () => {
    for (const t of ["Sučić trifft für Inter gegen Parma", "Livaković hält Elfmeter und Fenerbahce gewinnt", "Kovačić fällt verletzungsbedingt aus"])
      assert.deepEqual(checkLanguage(t, "de"), { ok: true, lang: "de" }, t);
  });
  test("kroatische Titel bleiben HR", () => {
    assert.deepEqual(checkLanguage("Trener Osasune: Budimir je motiviran, želi još golova", "hr"), { ok: true, lang: "hr" });
    assert.deepEqual(checkLanguage("Jako sam zadovoljan ždrijebom, rekao je Bilić", "hr"), { ok: true, lang: "hr" });
  });
  test("Eigennamen mit fremden Funktionswörtern zählen nicht", () => {
    assert.equal(checkLanguage("Zubac: Clippers Los Angeles", "de").ok, true);
  });
  test("Cyrillisch und fremde Schriften", () => {
    assert.equal(rejected("Динамо Загреб победио Осијек", "Sport Express"), "spam");
  });
});

describe("Namens-Mehrdeutigkeit (3938601, 925e8dc, 6a71113)", () => {
  const strips = (t: string, hint?: "football" | "combat") => withoutAmbiguousNames(t, { sportHint: hint }) !== t;
  test("Budimir: Brücken-Sanierung zählt nicht", () => {
    assert.ok(strips("Budimir: Die Sanierung der Pfeiler der Pelješac-Brücke soll im Frühjahr beginnen"));
  });
  test("Budimir mit Vorname oder Fußball-Kontext zählt", () => {
    for (const t of [
      "Ante Budimir erzielt sein 100. Tor für Osasuna beim 2:0 gegen Elche",
      "Osasuna 2:0 Elche: Tore von Aimar Oroz und Ante Budimir",
      "Budimir trifft doppelt für Osasuna",
      "Budimir, Ante: Vertrag bei Osasuna verlängert",
    ])
      assert.ok(!strips(t), t);
    assert.ok(!strips("Budimir je motiviran", "football"), "HRT-Fußballrubrik");
  });
  test("Soldić: Nachwuchskicker zählt nicht, Roberto/Kampfsport zählt", () => {
    assert.ok(strips("Soldic (16) glänzt erneut – Schwabenritter & Landsberg holen Heimremis"));
    assert.ok(strips("Top-Talent Soldic in der Warteschleife: Kann ein 16-Jähriger die Club-Offensive beleben?"));
    assert.ok(!strips("Roberto Soldić kämpft wieder in der UFC"));
    assert.ok(!strips("Soldić gewinnt per Knockout im Käfig"));
    assert.ok(strips("Soldić Budimir Pelješac", "football"));
  });
  test("Stanišić: Namensvetterin zählt nicht (925e8dc)", () => {
    assert.ok(strips("Lana Stanišić wechselt von Face TV zu Arena Sport 2026"));
    assert.ok(!strips("Josip Stanišić wechselt zu Bayern: Vertrag bis 2029"));
    assert.ok(!strips("Stanišić trifft für Leverkusen gegen Dinamo"));
  });
  test("weitere Namen: mit Sportkontext ja, ohne nein", () => {
    assert.ok(!strips("Ivan Perišić fit für PSV-Spiel gegen AZ, bestätigt Bosz"));
    assert.ok(!strips("Manchester City 1:1 bei Brentford: Kovačić verletzt"));
    assert.ok(strips("Kovačić eröffnet neues Restaurant in der Innenstadt"));
    assert.ok(strips("Marko Perišić neuer Bürgermeister der Gemeinde"));
  });
  test("Screen: Budimir-Brücke wird ohne weiteren Kroatien-/Sportbezug nicht relevant", async () => {
    const r = screen("Budimir: Die Sanierung der Pfeiler der Pelješac-Brücke soll im Frühjahr beginnen", "Portal.hr");
    assert.equal(r.ok && r.rel.toLowerCase().includes("budimir"), false);
  });
});

describe("Wien/Vienna, Datum im Titel, Re-Uploads, unzuverlässige Quellen", () => {
  test("Wien/Vienna/Beč (328680a)", () => {
    assert.equal(rejected("CROVOX Vienna 2026: Erstes Festival kroatischer Stimmen vorgestellt", "HRT"), "vienna");
    assert.equal(rejected("Dinamo und ganz Wien darf mitmachen", "KOSMO"), "vienna");
    assert.ok(mentionsVienna("Hrvatska u Beču"));
    assert.ok(mentionsVienna("Wiener Neustadt"));
    assert.ok(!mentionsVienna("Bečić trifft für Osijek"));
  });
  test("altes Datum im Titel (77fcc23, c4a0177)", () => {
    assert.ok(titleDateTooOld("Kroatien gegen Spanien am 29.09.2026", "2026-10-06T10:00:00Z"));
    assert.ok(!titleDateTooOld("Kroatien gegen Irland am 27.03.2027", "2026-12-06T10:00:00Z"));
    assert.ok(titleDateTooOld("Modrić-Operation vom 27.04.: Jochbeinbruch", "2026-11-17T10:00:00Z"));
    assert.ok(titleDateTooOld("Kroatien - Tschechien (am 15. November)", "2026-12-06T10:00:00Z"));
    assert.ok(!titleDateTooOld("Kroatien - Niederlande am 8. Dezember", "2026-12-06T10:00:00Z"));
  });
  test("Video-Reuploads (67b5fdd)", () => {
    assert.equal(rejected("A - B | Highlights 3. Liga | MAGENTA SPORT Kovacic (9nvLDcUBHQ)", "YouTube"), "video-reupload");
    assert.equal(rejected("Osasuna - Elche: Tor zum 2:0 durch Budimir | Match-Clip La Liga | Video", "kicker"), "video-reupload");
  });
  test("maschinell übersetzte Aggregatoren und Amateurportale (bab0f97, c4a0177, fb50994, 925e8dc)", () => {
    assert.equal(rejected("Luka Modric ist verletzt und wird den Rest der Saison verpassen", "Vietnam.vn"), "unreliable-source");
    assert.equal(rejected("Luka Modric unterzieht sich einer Operation wegen eines Jochbeinbruchs.", "L'Unione Sarda"), "unreliable-source");
    assert.equal(rejected("Leverkusen trifft erstmals auf Dinamo Zagreb und ehrt Kroaten-Legenden", "SuaraGarut.ID"), "unreliable-source");
    assert.equal(rejected("Soldic (16) glänzt erneut – Schwabenritter & Landsberg holen Heimremis", "FuPa"), "unreliable-source");
    // seriöse fremdsprachige Medien (von Google übersetzt) bleiben – Modrić/Milan-Meldungen sind echte Nachrichten
    assert.equal(rejected("Milan gegen Parma: Modric kehrt zurück", "La Gazzetta dello Sport"), null);
  });
  test("Themen-Ausschluss (8f47f30) – aber 'Wettbewerb' und 'Statistiken sind egal' nicht", () => {
    assert.equal(rejected("Kroatien-Film gewinnt Preis", "Google"), "excluded-topic");
    assert.equal(rejected("Wettquoten für Dinamo gegen Osijek", "Google"), "excluded-topic");
    assert.equal(rejected("Dinamo im Wettbewerb um den Titel: Osijek verliert 0:2", "KarloBag.eu"), null);
  });
});

const item = (title: string, source: string, hoursAgo: number, over: Partial<NewsItem> = {}, now = Date.parse(PUB)): NewsItem => ({
  title,
  url: `https://x.test/${encodeURIComponent(source)}/${encodeURIComponent(title).slice(0, 40)}`,
  source,
  publishedAt: new Date(now - hoursAgo * 3600_000).toISOString(),
  lang: "de",
  sport: "football",
  ...scoreHeadline(title),
  ...over,
});

describe("Duplikate und dieselbe Partie (e682be5, 2667e19)", () => {
  test("Dinamo–Leverkusen 0:2 dreifach → einmal", () => {
    const list = [
      item("Die Highlights des 2:0-Erfolgs bei Dinamo Zagreb", "Bayer04.de", 3),
      item("Bayer gewann 0:2 gegen Dinamo Zagreb – Dinamo schließt die Gruppe ab", "Portal.hr", 4),
      item("Tillman und Quansah hebeln Dinamo aus: Leverkusen gewinnt in Zagreb", "Kicker", 5),
    ];
    assert.equal(diversifyStories(list).length, 1);
  });
  test("derselbe Spieler + gleiche Geschichte (Budimir 100. Tor)", () => {
    const list = [
      item("Ante Budimir erzielt sein 100. Tor für Osasuna beim 2:0 gegen Elche", "KarloBag.eu", 5),
      item("Osasuna 2:0 Elche: Tore von Aimar Oroz und Ante Budimir", "Tu Futbolero", 6),
    ];
    assert.equal(diversifyStories(list).length, 1);
  });
  test("höchstens 2 Meldungen pro Spieler", () => {
    const list = [
      item("Modrić: Vier Faktoren für seine Zukunft in Mailand", "KarloBag.eu", 1),
      item("Van der Vaart wählte Modrić als idealen Mittelfeldpartner", "Tribuna", 2),
      item("Kasparov über Modrić: Zahlen belegen seinen Wert", "Sport1", 3),
    ];
    assert.equal(diversifyStories(list).length, 2);
  });
  test("Zwei Meldungen über verschiedene Spiele bleiben getrennt", () => {
    const list = [
      item("Hajduk schlägt Rijeka 2:1 im Derby der Küste", "Kicker", 3),
      item("Dinamo besiegt Osijek mit 7:0", "Kicker", 4),
    ];
    assert.equal(diversifyStories(list).length, 2);
  });
  test("nahezu gleicher Titel: Token-/Trigramm-Ähnlichkeit", () => {
    const a = titleSig("Brentford und Manchester City trennen sich 1:1, Kovačić fällt verletzungsbedingt aus");
    const b = titleSig("Manchester City 1:1 bei Brentford: Kovačić verletzt");
    assert.ok(nearDuplicate(a, b));
    // verschiedene Ergebnisse = verschiedene Spiele
    assert.ok(!nearDuplicate(titleSig("Hajduk gegen Rijeka 2:1 im Derby der Küste"), titleSig("Hajduk gegen Rijeka 1:1 im Derby der Küste")));
  });
  test("beste Quelle bleibt (HRT > Qualitätsmedium > Aggregator), sonst die jüngste", () => {
    const t = "Dinamo übernimmt mit einem 7:0-Sieg gegen Osijek die Tabellenführung in der HNL";
    const kept = dedupeNews([item(t, "Tu Futbolero", 1), item(t + ".", "Kicker", 3), item(t + "!", "Index.hr", 5)]);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].source, "Kicker");
    const same = dedupeNews([item(t, "Blog A", 6), item(t + ".", "Blog B", 2)]);
    assert.equal(same[0].source, "Blog B");
    assert.ok(sourceTier("HRT Sport") > sourceTier("Kicker") && sourceTier("Kicker") > sourceTier("Tu Futbolero"));
  });
  test("Sprachen werden nicht vermischt (DE/HR strikt getrennt)", () => {
    const de = item("Dinamo Zagreb gewinnt gegen Osijek 7:0", "Kicker", 2);
    const hr = item("Dinamo Zagreb gewinnt gegen Osijek 7:0", "HRT Sport", 2, { lang: "hr", url: "https://hrt/x" });
    assert.equal(dedupeNews([de, hr]).length, 2);
  });
});

describe("Wiederholungen: gleiche Geschichte kommt nicht wieder, alte Geschichten bekommen kein neues Datum", () => {
  const now = Date.parse(PUB);
  test("Kramarić-Meldung ein Tag später von anderem Medium erneut", () => {
    const first = item("Andrej Kramarić mit 332 Einsätzen in der Bundesliga", "KarloBag.eu", 40);
    const again = item("Andrej Kramarić mit 332 Einsätzen in der Bundesliga: Rekord", "Sport1", 2);
    assert.equal(pickNews([first, again], { lang: "de", now, min: 0 }).length, 0, "weder die alte (>36 h) noch die Wiederholung");
    assert.ok(!pickNews([first, again], { lang: "de", now, min: 6 }).includes(again), "Wiederholung nie, auch nicht als Auffüller");
  });
  test("neue Fakten (anderes Ergebnis) sind keine Wiederholung", () => {
    const a = item("Dinamo besiegt Osijek mit 7:0", "Kicker", 30);
    const b = item("Dinamo besiegt Osijek mit 3:1", "Kicker", 2);
    assert.equal(isRehash(a, b), false);
  });
  test("firstSeen aus dem Pool-Dedupe: neu indexierte Fassung einer 2 Tage alten Meldung fällt weg", () => {
    const orig = item("Modrić verlässt Milan wohl bei Vertragsende im Sommer 2027", "Tu Futbolero", 50);
    const reindexed = item("Modrić verlässt Milan wohl bei Vertragsende im Sommer 2027", "Kicker", 1);
    const pool = dedupeNews([orig, reindexed]);
    assert.equal(pool.length, 1);
    assert.ok(pool[0].firstSeen);
    assert.equal(pickNews(pool, { lang: "de", now, min: 1 }).length, 0);
    assert.equal(dropRehashes([orig, reindexed]).length, 1);
  });
  test("frische Meldungen ohne Vorgänger bleiben", () => {
    const n = item("Dinamo übernimmt die Tabellenführung in der HNL", "Kicker", 2);
    assert.equal(pickNews([n], { lang: "de", now, min: 1 }).length, 1);
  });
  test("Folgemeldung mit neuen Fakten bleibt", () => {
    const a = item("Modrić: Vier Faktoren für seine Zukunft in Mailand", "KarloBag.eu", 26);
    const b = item("Milan bestätigt Gespräche über Modrić-Vertrag", "Kicker", 2);
    assert.equal(dropRehashes([a, b]).length, 2);
  });
});

describe("Etiketten (4295821, bbfb01c, 3938601)", () => {
  test("Derbi nur bei echter Paarung Hajduk–Dinamo", () => {
    assert.notEqual(scoreHeadline("Određeni suci Dinamu i Hajduku u europskim izazovima").tag, "derby");
    assert.equal(scoreHeadline("Hajduk - Dinamo 2:1: Derbi na Poljudu").tag, "derby");
  });
});

/* ---------- Ende-zu-Ende mit nachgestellten RSS-Antworten ---------- */

const rss = (items: Array<{ title: string; source: string; at: string }>) =>
  `<?xml version="1.0"?><rss><channel>${items
    .map(
      (i, n) =>
        `<item><title>${i.title.replace(/&/g, "&amp;")} - ${i.source}</title><link>https://news.google.com/rss/articles/${n}</link><pubDate>${new Date(i.at).toUTCString()}</pubDate><source url="https://x.test">${i.source}</source></item>`
    )
    .join("")}</channel></rss>`;

async function withFeed<T>(xml: string, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(xml, { status: 200 })) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}

describe("Ende-zu-Ende: loadGoogle / loadHrt mit nachgestellten Feeds", () => {
  const at = "2026-12-06T10:00:00Z";
  const footballDe = GOOGLE_FEEDS.find((f) => f.lang === "de" && f.football)!;
  const otherDe = GOOGLE_FEEDS.find((f) => f.lang === "de" && !f.football)!;
  const footballHr = GOOGLE_FEEDS.find((f) => f.lang === "hr" && f.football)!;

  test("Fußball-Feed DE: Müll raus, echte Meldungen bleiben", async () => {
    const titles: Array<[string, string, boolean]> = [
      ["Budimir: Die Sanierung der Pfeiler der Pelješac-Brücke soll im Frühjahr beginnen", "Portal.hr", false],
      ["Lana Stanišić wechselt von Face TV zu Arena Sport 2026", "KarloBag.eu", false],
      ["Fußball Nations League C Frauen: Kroatien gegen Gibraltar - Ergebnisse - 2. Gruppenspieltag - 2027", "sportschau.de", false],
      ["LIVE: Dinamo Zagreb – Bayer 04 Leverkusen", "Sky Sport Austria", false],
      ["Zadar - Dinamo Zagreb 87:61 Basketball Dinamo", "Sport", false],
      ["Dinamo Zagreb gegen Bayer 04 Leverkusen live im TV und Stream: Hier sehen Sie die Europa League", "FR", false],
      ["Leverkusen trifft erstmals auf Dinamo Zagreb und ehrt Kroaten-Legenden", "SuaraGarut.ID", false],
      ["Ante Budimir erzielt sein 100. Tor für Osasuna beim 2:0 gegen Elche", "KarloBag.eu", true],
      ["Ivan Perišić fit für PSV-Spiel gegen AZ, bestätigt Bosz", "KarloBag.eu", true],
      ["Dinamo übernimmt mit einem 7:0-Sieg gegen Osijek die Tabellenführung in der HNL.", "Portal.hr", true],
      ["Manchester City 1:1 bei Brentford: Kovačić verletzt", "KarloBag.eu", true],
    ];
    const out = await withFeed(rss(titles.map(([title, source]) => ({ title, source, at }))), () => loadGoogle(footballDe));
    const got = new Set(out.map((n) => n.title));
    for (const [title, , keep] of titles) assert.equal(got.has(title), keep, title);
  });
  test("Kampfsport-Feed DE: Nachwuchskicker Soldic raus, Roberto Soldić bleibt", async () => {
    const titles: Array<[string, string, boolean]> = [
      ["Top-Talent Soldic in der Warteschleife: Kann ein 16-Jähriger die Club-Offensive beleben?", "NN.de", false],
      ["Roberto Soldić kehrt in den Käfig zurück: UFC-Kampf angesetzt", "MMA Fighting DE", true],
    ];
    const out = await withFeed(rss(titles.map(([title, source]) => ({ title, source, at }))), () => loadGoogle(otherDe));
    const got = new Set(out.map((n) => n.title));
    for (const [title, , keep] of titles) assert.equal(got.has(title), keep, title);
  });
  test("HR-Feed: deutsche Titel kommen nicht in die HR-Liste, HR-Titel nicht in die DE-Liste", async () => {
    const out = await withFeed(
      rss([
        { title: "Dinamo pobijedio Osijek s čak 7:0!", source: "Index.hr", at },
        { title: "Dinamo übernimmt die Tabellenführung gegen Osijek", source: "KarloBag.eu", at },
      ]),
      () => loadGoogle(footballHr)
    );
    const hr = pickNews(out, { lang: "hr", now: Date.parse(at) + 3600_000, min: 1 });
    const de = pickNews(out, { lang: "de", now: Date.parse(at) + 3600_000, min: 1 });
    assert.deepEqual(hr.map((n) => n.title), ["Dinamo pobijedio Osijek s čak 7:0!"]);
    assert.deepEqual(de.map((n) => n.title), ["Dinamo übernimmt die Tabellenführung gegen Osijek"]);
  });
  test("HRT: Vatreni-Etikett nur bei Fußball, Namensvetter weg, Budimir in Fußballrubrik bleibt", async () => {
    const hrt = (title: string, path: string, n: number) =>
      `<item><title>${title}</title><link>https://sport.hrt.hr/${path}/${n}</link><pubDate>${new Date(at).toUTCString()}</pubDate></item>`;
    const xml = `<rss><channel>${hrt("Trener Osasune: Budimir je motiviran, želi još golova", "hrvatski-nogomet", 1)}${hrt("Hrvatska reprezentacija otputovala u Kinu na SP", "ostali-sportovi", 2)}${hrt("CROVOX Vienna 2026: Festival kroatischer Stimmen", "hrvatski-nogomet", 3)}</channel></rss>`;
    const out = await withFeed(xml, () => loadHrt());
    assert.ok(out.some((n) => n.title.startsWith("Trener Osasune")));
    assert.ok(!out.some((n) => /Vienna/.test(n.title)));
    assert.ok(out.every((n) => !(n.tag === "vatreni" && n.sport !== "football")));
  });
});
