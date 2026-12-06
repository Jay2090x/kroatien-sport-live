# verify:all – täglicher Datencheck der Live-Seite

Prüft die Produktionsseite (DE und HR) gegen freie Quellen (ESPN, TheSportsDB, Wikipedia über `verify:hnl`) und schreibt einen Bericht mit **OK**, **WARN** und **FAIL**.

```bash
npm run verify:all                         # https://kroatien-sport-live.vercel.app
npm run verify:all -- --url https://…     # andere Adresse, alternativ VERIFY_URL=…
npm run verify:all -- --skip-hnl           # ohne die ca. 2 Min. lange TheSportsDB-Gegenprobe
npm run verify:all -- --json               # zusätzlich eine maschinenlesbare Zeile
```

Exit-Code 1 bei mindestens einem FAIL, sonst 0 (WARN allein beendet mit 0). Dauer typisch etwa 3 Minuten, mit `--skip-hnl` etwa 1 Minute.

Der erste Abruf einer ISR-Seite ist oft veraltet und stößt nur die Neuberechnung an. Das Skript holt jede Seite deshalb zwei- bis viermal (wichtige Seiten öfter, mit Pause dazwischen) und wertet den letzten Abruf; ein älterer erster Abruf wird nur als Hinweis vermerkt. Query-Parameter umgehen den ISR-Cache nicht; die Live-API bekommt eigene Cache-Buster.

## Was geprüft wird

- Nächstes Vatreni-Spiel gegen ESPN, über mehrere Abrufe hinweg stabil
- Letzte Ergebnisse vollständig (inkl. ESPN-Scoreboard-Fallback), DE und HR identisch
- LIVE-Leiste: Stand und Minute gleich der Spielseite; Leiste neutral, wenn nichts läuft
- HNL-Tabelle: intern stimmig (Pkt = 3S+U, Spiele zur Runde passend), DE = HR, Abgleich mit `verify:hnl` (TheSportsDB + Wikipedia)
- Nations-League-Tabelle gegen ESPN
- Keine vergangenen Termine unter „Demnächst“ / „Uskoro“
- Sprachtrennung DE/HR (Stichprobe der Oberfläche)
- Kein „Wien“ / „Vienna“ / „Beč“ im sichtbaren Text, in Attributen, sitemap, robots, API
- Schlagzeilen: Ticker-, Ticket-, Kader- und Tabellen-Muster, Duplikate, auffällig alte Daten
- Interne Links und Bilder auf den Hauptseiten

## Verwendung in der Routine „Kroatien-Seite Datencheck“

1. Im Repo `npm run verify:all` ausführen (etwa 3 Minuten). Für eine schnelle Kontrolle reicht `-- --skip-hnl`; die HNL-Gegenprobe mindestens im täglichen Lauf mitnehmen.
2. Nur den Block **„Von Hand zu prüfen“** am Ende lesen (WARN und FAIL). Gibt es keinen, ist nichts zu melden.
3. Jeden WARN/FAIL-Punkt kurz gegen die genannte Quelle prüfen (ESPN, EHF, hnl.hr, Wikipedia).
4. **FAIL** ist ein wahrscheinlicher Fehler auf der Seite. Kurz auf Deutsch berichten und Josie um Freigabe bitten, bevor etwas geändert oder gemergt wird.
5. **WARN** ist eine Heuristik. Typisch harmlos: Wikipedia hinkt nach einem Spieltag hinter `verify:hnl` hinterher. Ein fehlender Endstand bei einem kuratierten Handballspiel muss im Spielbericht des Verbands (EHF/IHF, plus eine zweite Quelle) nachgeschlagen und erst nach Josies OK in `src/lib/sport-meta.ts` als `score` eingetragen werden.

Nichts live schalten und nicht nach `main` mergen, bevor Josie ausdrücklich zustimmt.
