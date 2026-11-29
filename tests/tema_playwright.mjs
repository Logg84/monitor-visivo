// Prova nel browser: selettore tema chiaro/scuro (tema.js) — segue il sistema, il pulsante cambia, la scelta vale su tutte le pagine.
import { createRequire } from "node:module"; const { chromium } = createRequire(import.meta.url)("playwright"); import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const root = new URL("../site/", import.meta.url).pathname;
const j = (r, o, s = 200) => { r.writeHead(s, { "content-type": "application/json" }); r.end(JSON.stringify(o)); };
let falliti = 0; const ok = (n, c) => { if (!c) falliti++; console.log((c ? "✓ " : "✗ ") + n); };
const srv = http.createServer((q, r) => {
  const u = q.url.split("?")[0];
  if (u.startsWith("/api/")) return j(r, { errore: "non disponibile" }, 404);
  const f = path.join(root, u === "/" ? "index.html" : u);
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end(); }
    r.setHeader("content-type", f.endsWith(".js") ? "text/javascript" : f.endsWith(".json") ? "application/json" : f.endsWith(".css") ? "text/css" : "text/html"); r.end(d); });
}).listen(8771, async () => {
  const b = await chromium.launch();
  const sfondo = (p) => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const luminosita = (c) => { const m = c.match(/\d+/g).map(Number); return (m[0] + m[1] + m[2]) / 3; };
  const nuova = async (schema) => { const ctx = await b.newContext({ colorScheme: schema, viewport: { width: 1400, height: 900 } }); const p = await ctx.newPage(); p.on("pageerror", (e) => { falliti++; console.log("ERR", e.message); }); return [ctx, p]; };
  // 1) sistema scuro → scuro, nessun data-tema; il pulsante propone il chiaro
  let [ctx, p] = await nuova("dark");
  await p.goto("http://localhost:8771/screening.html"); await p.waitForTimeout(300);
  ok("sistema scuro: sfondo scuro", luminosita(await sfondo(p)) < 60);
  ok("sistema scuro: nessuna scelta salvata", (await p.evaluate(() => document.documentElement.dataset.tema)) === undefined);
  ok("pulsante presente e propone il chiaro", (await p.textContent("#tema")) === "☀️" && (await p.getAttribute("#tema", "title")).includes("chiaro"));
  // 2) clic → chiaro, salvato, vale anche nelle altre pagine
  await p.click("#tema"); await p.waitForTimeout(150);
  ok("clic: data-tema=chiaro e sfondo chiaro", (await p.evaluate(() => document.documentElement.dataset.tema)) === "chiaro" && luminosita(await sfondo(p)) > 200);
  ok("pulsante ora propone lo scuro", (await p.textContent("#tema")) === "🌙");
  ok("scelta salvata nel browser", (await p.evaluate(() => localStorage.getItem("tema"))) === "chiaro");
  for (const pg of ["index", "watchlist", "macro", "settori", "report", "profilo", "richiedi"]) {
    await p.goto(`http://localhost:8771/${pg}.html`); await p.waitForTimeout(250);
    ok(`${pg}: tema chiaro mantenuto`, (await p.evaluate(() => document.documentElement.dataset.tema)) === "chiaro" && luminosita(await sfondo(p)) > 200 && !!(await p.$("#tema")));
  }
  // 3) lo script in <head> imposta il tema prima del disegno (niente lampo): attributo già presente alla fine del parsing di <head>
  await p.goto("http://localhost:8771/screening.html"); 
  ok("attributo impostato prima del body (script in head)", (await p.evaluate(() => /tema\.js/.test(document.head.innerHTML) && document.documentElement.dataset.tema === "chiaro")));
  // 4) la scelta prevale sul sistema: sistema chiaro + scelta scuro
  await ctx.close(); [ctx, p] = await nuova("light");
  await p.goto("http://localhost:8771/screening.html"); await p.waitForTimeout(250);
  ok("sistema chiaro: sfondo chiaro", luminosita(await sfondo(p)) > 200);
  await p.click("#tema"); await p.waitForTimeout(150);
  ok("scelta scuro prevale sul sistema chiaro", (await p.evaluate(() => document.documentElement.dataset.tema)) === "scuro" && luminosita(await sfondo(p)) < 60);
  await p.goto("http://localhost:8771/macro.html"); await p.waitForTimeout(250);
  ok("scelta scuro mantenuta su un'altra pagina", luminosita(await sfondo(p)) < 60);
  // 5) evento per i grafici
  const ev = await p.evaluate(() => new Promise((res) => { addEventListener("tema-cambiato", (e) => res(e.detail), { once: true }); window.Tema.imposta("chiaro"); }));
  ok("evento tema-cambiato emesso con il nuovo tema", ev === "chiaro");
  // 6) stampa del Report: sempre chiara anche con tema scuro scelto
  await p.evaluate(() => window.Tema.imposta("scuro")); await p.goto("http://localhost:8771/report.html"); await p.emulateMedia({ media: "print" }); await p.waitForTimeout(200);
  ok("report in stampa: sfondo bianco anche con tema scuro", luminosita(await sfondo(p)) > 250 && !(await p.isVisible("#tema")));
  await b.close(); srv.close();
  console.log(falliti ? `\n${falliti} controlli falliti` : "\ntutti i controlli ok"); process.exit(falliti ? 1 : 0);
});
