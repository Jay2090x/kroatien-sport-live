// Selbsttest für verify:all: Proxy vor die Live-Seite, der absichtlich Fehler einbaut.
// Start: node scripts/verify/test/mutate-proxy.mjs 8787 &   danach: npm run verify:all -- --url http://localhost:8787 --skip-hnl
// Erwartung: jede Mutation unten wird als FAIL/WARN gemeldet.
import http from "node:http";
const PORT = Number(process.argv[2] || 8787);
const UP = process.env.UPSTREAM || "https://kroatien-sport-live.vercel.app";
let n = 0;
http
  .createServer(async (req, res) => {
    const r = await fetch(UP + req.url, { headers: { "user-agent": "mutate-proxy" } });
    const type = r.headers.get("content-type") ?? "";
    let body = Buffer.from(await r.arrayBuffer());
    if (type.includes("text/html") && r.status === 200) {
      let s = body.toString("utf8");
      const path = req.url.split("?")[0];
      if (path === "/") {
        n++;
        if (n % 2) s = s.replace("Sa., 27. März, 20:45", "Di., 30. März, 20:45"); // instabil + falsch
        s = s.replace(/(<td[^>]*>)37(<\/td>)/, "$136$2"); // HNL-Punkte (falls Tabelle als td)
        s = s.replace("</body>", "<p>Treffpunkt Wien</p></body>"); // Wien
        s = s.replace('<span class="r-score">2<!-- -->:<!-- -->1</span>', '<span class="r-score">2<!-- -->:<!-- -->2</span>'); // letztes Ergebnis falsch
        const k = s.indexOf("Gruppe A3");
        s = s.slice(0, k) + s.slice(k).replace(">15<", ">14<"); // Nations-League-Punkte (ENG)
      }
      if (path === "/sport") {
        s = s.replace("Morgen · Montag, 7. Dezember", "Donnerstag, 3. Dezember"); // Termin in der Vergangenheit unter Demnächst
        s = s.replace("Handball-EM der Damen 2026: Tschechien - Kroatien (zeitversetzt)", "Kroatien gegen Spanien Liveticker - Nations League");
      }
      if (path === "/hr") s = s.replace("Sljedeća utakmica reprezentacije", "Nächstes Länderspiel Heute"); // deutsche UI auf HR
      if (path === "/vatreni") s = s.replace(">2 : 1<", ">2 : 0<"); // Ergebnis falsch
      body = Buffer.from(s);
    }
    res.writeHead(r.status, { "content-type": type });
    res.end(body);
  })
  .listen(PORT, () => console.error(`mutate-proxy auf :${PORT} → ${UP}`));
