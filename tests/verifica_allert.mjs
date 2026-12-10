// Archivio allert (90 giorni) e commenti: Worker con D1 simulato (SQLite). Nessuna rete.
import assert from "node:assert/strict"; import { DatabaseSync } from "node:sqlite";
import worker from "../src/worker.js"; import * as al from "../src/allert.js";
const ok = (n) => console.log("✓ " + n);
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "k1", alg: "RS256", use: "sig" };
const b64url = (b) => Buffer.from(b).toString("base64url");
const DOM = "team.cloudflareaccess.com", AUD = "aud1";
const firma = async (email) => { const h = b64url(JSON.stringify({ alg: "RS256", kid: "k1" })), p = b64url(JSON.stringify({ email, aud: [AUD], iss: "https://" + DOM, exp: Math.floor(Date.now() / 1000) + 600 })); const s = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(`${h}.${p}`)); return `${h}.${p}.${b64url(s)}`; };
const sq = new DatabaseSync(":memory:");
const db = { prepare: (q) => { let a = []; const st = () => sq.prepare(q); const o = { bind: (...x) => { a = x; return o; }, first: async () => st().get(...a) || null, all: async () => ({ results: st().all(...a) }), run: async () => { st().run(...a); return {}; }, _run: () => st().run(...a) }; return o; }, batch: async (l) => { for (const s of l) s._run(); } };
globalThis.fetch = async (url) => (String(url).includes("/certs") ? new Response(JSON.stringify({ keys: [jwk] })) : new Response("{}", { status: 404 }));
const env = { ACCESS_TEAM_DOMAIN: DOM, ACCESS_AUD: AUD, ADMIN_EMAILS: "admin@x.it", ACCESSO_APERTO: "1", DB: db, ASSETS: { fetch: async () => new Response("{}", { status: 404 }) } };
const ctx = { waitUntil: () => {} };
const chiama = async (email, metodo, percorso, corpo, extra = {}) => worker.fetch(new Request("https://x.dev" + percorso, { method: metodo, headers: { "content-type": "application/json", ...(email ? { "cf-access-jwt-assertion": await firma(email) } : {}), ...extra }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) }), env, ctx);

// utenti: u@ abilitato, v@ abilitato, w@ solo richiesta
for (const [m, n] of [["u@x.it", "Utente Uno"], ["v@x.it", "Utente Due"], ["w@x.it", "Utente Tre"]]) await chiama(m, "POST", "/api/utenti/richiesta", { nome: n });
for (const m of ["u@x.it", "v@x.it"]) await chiama("admin@x.it", "POST", "/api/utenti/azione", { azione: "approva", email: m });

await al.schema(db);
const ora = new Date(), iso = (g) => new Date(ora.getTime() - g * 864e5).toISOString();
const ins = (chiave, g, tipo, ticker, testo, link = null) => sq.prepare("INSERT INTO allert (chiave, creato, tipo, ticker, testo, link) VALUES (?,?,?,?,?,?)").run(chiave, iso(g), tipo, ticker, testo, link);
ins("vecchio", 120, "segnale", "OLD", "troppo vecchio");
ins("a1", 10, "segnale", "AAA", "🟢 AAA segnale 5/6", "https://www.tradingview.com/chart/?symbol=NYSE:AAA");
ins("a2", 5, "range", "BBB", "BBB uscita dal range");
ins("a3", 2, "retest", "CCC.MI", "CCC retest tenuto");
for (let i = 0; i < 40; i++) ins("x" + i, 1, "evento", "E" + i, "evento " + i);

let r = await chiama(null, "GET", "/api/allert"); assert.equal(r.status, 401); ok("senza login: 401");
r = await chiama("w@x.it", "GET", "/api/allert"); assert.equal(r.status, 403); ok("utente non abilitato: 403 (porta del portale)");
r = await chiama("u@x.it", "GET", "/api/allert"); assert.equal(r.status, 200); let j = await r.json();
assert.equal(j.allert.length, 30); assert.equal(j.altri, true); assert.equal(j.giorni, 90); assert.ok(j.allert[0].id > j.allert[29].id);
assert.ok(!j.allert.some((a) => a.ticker === "OLD")); ok("prima pagina: 30 allert dal più recente, 90 giorni, il vecchio non c'è");
r = await chiama("u@x.it", "GET", "/api/allert?prima=" + j.ultimo_id); const j2 = await r.json();
assert.equal(j2.allert.length, 13); assert.equal(j2.altri, false); assert.ok(j2.allert.every((a) => a.id < j.ultimo_id)); assert.ok(!j2.allert.some((a) => a.ticker === "OLD")); ok("pagina successiva: i restanti 13 (3 + 10 evento), senza doppioni né vecchi");
r = await chiama("u@x.it", "GET", "/api/allert?tipo=range"); j = await r.json(); assert.deepEqual(j.allert.map((a) => a.ticker), ["BBB"]); ok("filtro per tipo");
r = await chiama("u@x.it", "GET", "/api/allert?q=ccc"); j = await r.json(); assert.deepEqual(j.allert.map((a) => a.ticker), ["CCC.MI"]); ok("ricerca per ticker (maiuscole indifferenti)");
r = await chiama("u@x.it", "GET", "/api/allert?q=" + encodeURIComponent("%")); j = await r.json(); assert.equal(j.allert.length, 0); ok("la ricerca non tratta % come jolly");
const idA = sq.prepare("SELECT id FROM allert WHERE chiave='a1'").get().id;

r = await chiama("u@x.it", "POST", "/api/allert/commento", { allert_id: idA, testo: "  Ottimo <b>segnale</b>  " }); assert.equal(r.status, 200);
r = await chiama("v@x.it", "POST", "/api/allert/commento", { allert_id: idA, testo: "Concordo" }); assert.equal(r.status, 200);
r = await chiama("u@x.it", "GET", "/api/allert?q=AAA"); j = await r.json(); let c = j.allert[0].commenti;
assert.equal(c.length, 2); assert.equal(c[0].nome, "Utente Uno"); assert.equal(c[0].testo, "Ottimo  b segnale /b"); assert.ok(!JSON.stringify(j).includes("@x.it")); ok("commenti salvati con il nome, tag HTML neutralizzati, nessuna email nella risposta");
assert.equal(c[0].mio, true); assert.equal(c[0].eliminabile, true); assert.equal(c[1].mio, false); assert.equal(c[1].eliminabile, false); ok("«mio» ed «eliminabile» dal punto di vista di chi legge");
r = await chiama("admin@x.it", "GET", "/api/allert?q=AAA"); j = await r.json(); assert.ok(j.allert[0].commenti.every((x) => x.eliminabile)); ok("l'amministratore può eliminare tutti");

r = await chiama("u@x.it", "POST", "/api/allert/commento", { allert_id: idA, testo: "   " }); assert.equal(r.status, 400);
r = await chiama("u@x.it", "POST", "/api/allert/commento", { allert_id: 999999, testo: "x" }); assert.equal(r.status, 404);
const idOld = sq.prepare("SELECT id FROM allert WHERE chiave='vecchio'").get().id;
r = await chiama("u@x.it", "POST", "/api/allert/commento", { allert_id: idOld, testo: "x" }); assert.equal(r.status, 404); ok("commento vuoto 400; allert inesistente o oltre 90 giorni 404");
r = await chiama("u@x.it", "POST", "/api/allert/commento", { allert_id: idA, testo: "z".repeat(900) }); assert.equal(r.status, 200);
assert.equal(sq.prepare("SELECT MAX(LENGTH(testo)) n FROM allert_commenti").get().n, 500); ok("testo troncato a 500 caratteri");
r = await chiama("u@x.it", "POST", "/api/allert/commento", { allert_id: idA, testo: "ciao" }, { origin: "https://altro.dev" }); assert.equal(r.status, 403); ok("origine diversa: 403");
r = await chiama("w@x.it", "POST", "/api/allert/commento", { allert_id: idA, testo: "ciao" }); assert.equal(r.status, 403); ok("non abilitato non può commentare");

// limite giornaliero (u ha già 2 commenti oggi)
for (let i = 0; i < al.MAX_COMMENTI_GIORNO - 2; i++) { r = await chiama("u@x.it", "POST", "/api/allert/commento", { allert_id: idA, testo: "c" + i }); assert.equal(r.status, 200, "c" + i); }
r = await chiama("u@x.it", "POST", "/api/allert/commento", { allert_id: idA, testo: "uno di troppo" }); assert.equal(r.status, 429); j = await r.json(); assert.ok(j.errore.includes("30"));
r = await chiama("admin@x.it", "POST", "/api/allert/commento", { allert_id: idA, testo: "admin senza limite" }); assert.equal(r.status, 200); ok("30 commenti al giorno per persona (429 oltre), admin escluso");

// commenti non letti, filtri e storico (10/12/2026)
{
  const idB = sq.prepare("SELECT id FROM allert WHERE chiave='a2'").get().id;
  await chiama("admin@x.it", "POST", "/api/allert/commento", { allert_id: idB, testo: "BBB da guardare" });
  let rr = await chiama("v@x.it", "GET", "/api/allert?com=con"); let jj = await rr.json();
  assert.ok(jj.allert.length >= 2 && jj.allert.every((a) => a.commenti.length > 0)); ok("filtro «con commenti»: solo allert commentati");
  rr = await chiama("v@x.it", "GET", "/api/allert?com=nuovi"); jj = await rr.json();
  const per = Object.fromEntries(jj.allert.map((a) => [a.ticker, a.nuovi_com]));
  assert.ok(per.BBB === 1 && per.AAA >= 1); assert.ok(jj.allert.find((a) => a.ticker === "BBB").commenti[0].nuovo === true); ok("filtro «non letti»: i commenti altrui sono nuovi");
  rr = await chiama("admin@x.it", "GET", "/api/allert?com=nuovi"); jj = await rr.json(); assert.ok(!jj.allert.some((a) => a.ticker === "BBB")); ok("i propri commenti non contano come non letti");
  rr = await chiama("v@x.it", "GET", "/api/allert/nuovi"); jj = await rr.json(); const prima = jj.com_nuovi; assert.ok(prima >= 2); ok("contatore commenti non letti nel menu");
  rr = await chiama("v@x.it", "POST", "/api/allert/letti", { allert_id: idB }); assert.equal(rr.status, 200);
  rr = await chiama("v@x.it", "GET", "/api/allert?q=BBB"); jj = await rr.json(); assert.equal(jj.allert[0].nuovi_com, 0);
  rr = await chiama("u@x.it", "GET", "/api/allert?q=BBB"); jj = await rr.json(); assert.equal(jj.allert[0].nuovi_com, 1); ok("«letto» è per utente: l'altro lo vede ancora nuovo");
  rr = await chiama("v@x.it", "GET", "/api/allert/nuovi"); jj = await rr.json(); assert.equal(jj.com_nuovi, prima - 1);
  rr = await chiama("v@x.it", "POST", "/api/allert/letti", { tutti: true }); assert.equal(rr.status, 200);
  rr = await chiama("v@x.it", "GET", "/api/allert/nuovi"); jj = await rr.json(); assert.equal(jj.com_nuovi, 0); ok("«segna tutti come letti» azzera il contatore");
  await chiama("admin@x.it", "POST", "/api/allert/commento", { allert_id: idB, testo: "ancora" });
  rr = await chiama("v@x.it", "GET", "/api/allert/nuovi"); jj = await rr.json(); assert.equal(jj.com_nuovi, 1); ok("un nuovo commento dopo la lettura torna «nuovo»");
  rr = await chiama("v@x.it", "POST", "/api/allert/letti", { allert_id: -1 }); assert.equal(rr.status, 400);
  rr = await chiama("w@x.it", "POST", "/api/allert/letti", { tutti: true }); assert.equal(rr.status, 403);
  rr = await chiama("v@x.it", "GET", "/api/allert/commenti"); jj = await rr.json();
  assert.ok(jj.commenti.length >= 3); assert.ok(jj.commenti.every((c, i, a) => !i || a[i - 1].id > c.id)); assert.ok(jj.commenti[0].ticker && jj.commenti[0].allert_testo); assert.ok(!JSON.stringify(jj).includes("@x.it")); ok("storico: commenti dal più recente con allert di riferimento, senza email");
  rr = await chiama("v@x.it", "GET", "/api/allert/commenti?nuovi=1"); jj = await rr.json(); assert.equal(jj.commenti.length, 1); assert.equal(jj.commenti[0].nuovo, true);
  rr = await chiama("v@x.it", "GET", "/api/allert/commenti?q=bbb"); jj = await rr.json(); assert.ok(jj.commenti.length >= 2 && jj.commenti.every((c) => c.ticker === "BBB" || /bbb/i.test(c.testo))); ok("storico: solo non letti e ricerca");
  rr = await chiama("v@x.it", "POST", "/api/allert/commenti", {}); assert.equal(rr.status, 405);
}

// eliminazione
const cv = sq.prepare("SELECT id FROM allert_commenti WHERE email='v@x.it'").get().id, cu = sq.prepare("SELECT id FROM allert_commenti WHERE email='u@x.it' LIMIT 1").get().id;
r = await chiama("u@x.it", "POST", "/api/allert/commento/elimina", { id: cv }); assert.equal(r.status, 403); ok("non si elimina il commento di un altro");
r = await chiama("v@x.it", "POST", "/api/allert/commento/elimina", { id: cv }); assert.equal(r.status, 200); ok("si elimina il proprio");
r = await chiama("admin@x.it", "POST", "/api/allert/commento/elimina", { id: cu }); assert.equal(r.status, 200); ok("l'amministratore elimina qualsiasi commento");
r = await chiama("u@x.it", "POST", "/api/allert/commento/elimina", { id: 123456 }); assert.equal(r.status, 404);
r = await chiama("u@x.it", "PUT", "/api/allert/commento", {}); assert.equal(r.status, 405);

// contatore dei non letti e esiti a 5/20/60 sedute
r = await chiama("u@x.it", "GET", "/api/allert/nuovi"); j = await r.json(); assert.equal(r.status, 200); assert.ok(j.max > 0); assert.equal(j.nuovi, 0); ok("nuovi senza «dopo»: restituisce solo l'ultimo id, contatore 0");
r = await chiama("u@x.it", "GET", "/api/allert/nuovi?dopo=" + (j.max - 3)); const jn = await r.json(); assert.equal(jn.nuovi, 3); assert.equal(jn.max, j.max); ok("nuovi dopo un id: conta solo gli allert più recenti");
r = await chiama("u@x.it", "GET", "/api/allert/nuovi?dopo=" + j.max); assert.equal((await r.json()).nuovi, 0);
r = await chiama(null, "GET", "/api/allert/nuovi"); assert.equal(r.status, 401); r = await chiama("w@x.it", "GET", "/api/allert/nuovi"); assert.equal(r.status, 403); ok("contatore: senza login 401, non abilitato 403");
r = await chiama("u@x.it", "POST", "/api/allert/nuovi", {}); assert.equal(r.status, 405);
sq.prepare("INSERT INTO allert_esiti (allert_id, giorni, rend, base, chiuso, data) VALUES (?,?,?,?,?,?)").run(idA, 5, 4.55, 110, 115, "2026-01-22");
sq.prepare("INSERT INTO allert_esiti (allert_id, giorni, rend, base, chiuso, data) VALUES (?,?,?,?,?,?)").run(idA, 20, -3.1, 110, 106.6, "2026-02-12");
r = await chiama("u@x.it", "GET", "/api/allert?q=AAA"); j = await r.json();
assert.deepEqual(j.allert[0].esiti.map((e) => [e.giorni, e.rend]), [[5, 4.55], [20, -3.1]]); assert.equal(j.allert[0].esiti[0].data, "2026-01-22"); ok("esiti nell'elenco: 5 e 20 sedute, in ordine, con la data della barra");
r = await chiama("u@x.it", "GET", "/api/allert?tipo=range"); j = await r.json(); assert.deepEqual(j.allert[0].esiti, []); ok("allert senza esiti: lista vuota");
sq.prepare("INSERT INTO allert (chiave, creato, tipo, ticker, testo) VALUES (?,?,?,?,?)").run("vecchio2", iso(120), "segnale", "OLD2", "x");
const idV = sq.prepare("SELECT id FROM allert WHERE chiave='vecchio2'").get().id;
sq.prepare("INSERT INTO allert_esiti (allert_id, giorni, rend) VALUES (?,?,?)").run(idV, 5, 1.0);

// pulizia oltre 90 giorni (con i relativi commenti)
sq.prepare("INSERT INTO allert_commenti (allert_id, email, nome, testo, creato) VALUES (?,?,?,?,?)").run(idOld, "u@x.it", "U", "commento su vecchio", iso(120));
await al.pulizia(db);
assert.equal(sq.prepare("SELECT COUNT(*) n FROM allert WHERE chiave='vecchio'").get().n, 0);
assert.equal(sq.prepare("SELECT COUNT(*) n FROM allert_commenti WHERE allert_id=?").get(idOld).n, 0);
assert.equal(sq.prepare("SELECT COUNT(*) n FROM allert_esiti WHERE allert_id=?").get(idV).n, 0);
assert.equal(sq.prepare("SELECT COUNT(*) n FROM allert_commenti WHERE allert_id=?").get(idA).n > 0, true); ok("pulizia: via allert e commenti oltre 90 giorni, il resto resta");
console.log("OK: verifica_allert");
