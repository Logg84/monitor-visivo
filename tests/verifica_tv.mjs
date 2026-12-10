// Test senza rete degli allert TradingView: token personale, webhook, conversione dei simboli, coda → watchlist (un solo commit).
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/worker.js";
import * as tv from "../src/tv.js";
import * as ut from "../src/utenti.js";
import { aB64, daB64 } from "../src/archivio.js";
const ok = (n) => console.log("✓ " + n);

// ── D1 simulato (SQLite) ──
const sq = new DatabaseSync(":memory:");
const db = { prepare: (q) => { const st = sq.prepare(q); let a = [];
  const o = { bind: (...x) => { a = x; return o; }, first: async () => st.get(...a) || null, all: async () => ({ results: st.all(...a) }), run: async () => { st.run(...a); return {}; }, _run: () => st.run(...a) }; return o; },
  batch: async (l) => { for (const s of l) s._run(); } };

// ── Migrazione: le righe esistenti prima della colonna «revisione» restano accettate ──
{
  const sq2 = new DatabaseSync(":memory:");
  sq2.exec("CREATE TABLE tv_livelli (email TEXT NOT NULL, ticker TEXT NOT NULL, livello REAL, stato TEXT NOT NULL DEFAULT 'ok', raw TEXT, aggiornato TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1, applicato INTEGER NOT NULL DEFAULT 0, chiusura REAL, data_chiusura TEXT, PRIMARY KEY (email, ticker))");
  sq2.exec("INSERT INTO tv_livelli (email, ticker, livello, aggiornato) VALUES ('a@x.it','NVDA',130.77,'2026-12-08T10:00:00Z')");
  const db2 = { prepare: (q) => { const st = sq2.prepare(q); let a = []; const o = { bind: (...x) => { a = x; return o; }, first: async () => st.get(...a) || null, all: async () => ({ results: st.all(...a) }), run: async () => { st.run(...a); return {}; }, _run: () => st.run(...a) }; return o; }, batch: async (l) => { for (const x of l) x._run(); } };
  tv._azzeraSchema(); await tv.schema(db2); tv._azzeraSchema(); await tv.schema(db2);   // due volte: la colonna c'è già la seconda
  assert.equal(sq2.prepare("SELECT revisione FROM tv_livelli WHERE ticker='NVDA'").get().revisione, "accettato"); ok("migrazione: gli allert già presenti restano accettati (nessun cambio di comportamento)");
  tv._azzeraSchema();
}

// ── Conversione dei simboli ──
sq.exec("CREATE TABLE punteggi (ticker TEXT)"); sq.exec("INSERT INTO punteggi VALUES ('AIR.PA'), ('ASML.AS'), ('DUP.PA'), ('DUP.AS')");
const cv = (r, y) => tv.convertiTicker(r, y, db);
assert.deepEqual(await cv("NASDAQ:AAPL"), { ok: true, ticker: "AAPL" }); ok("NASDAQ: simbolo invariato");
assert.equal((await cv("NYSE:BRK.B")).ticker, "BRK-B"); ok("classe di azioni USA: BRK.B → BRK-B");
assert.equal((await cv("MIL:ENI")).ticker, "ENI.MI"); ok("Milano → .MI");
assert.equal((await cv("XETR:SAP")).ticker, "SAP.DE"); ok("Xetra → .DE");
assert.equal((await cv("LSE:BP.")).ticker, "BP.L"); ok("Londra: «BP.» → BP.L");
assert.equal((await cv("EURONEXT:AIR")).ticker, "AIR.PA"); assert.equal((await cv("EURONEXT:ASML")).ticker, "ASML.AS"); ok("Euronext risolto con i titoli già nel portale");
assert.equal((await cv("EURONEXT:DUP")).ok, false); ok("Euronext ambiguo (Parigi e Amsterdam) → da verificare");
assert.equal((await cv("EURONEXT:ZZZ")).ok, false); ok("Euronext sconosciuto → da verificare");
const nr = await cv("TSX:RY"); assert.ok(!nr.ok && nr.motivo.includes("TSX")); ok("borsa non riconosciuta: nessun suffisso inventato");
assert.equal((await cv("TSX:RY", "RY.TO")).ticker, "RY.TO"); ok("simbolo Yahoo esplicito nel messaggio (campo y) vince");
assert.equal((await cv("AAPL")).senza_borsa, true); ok("senza borsa: accettato com'è");
assert.equal((await cv("NASDAQ:../x")).ok, false); ok("simbolo non valido rifiutato");

// ── Messaggio di default di TradingView (testo libero) ──
const N = tv.leggiNumero;
assert.equal(N("130.77"), 130.77); assert.equal(N("130,77"), 130.77); assert.equal(N("1,234.56"), 1234.56); assert.equal(N("1.234,56"), 1234.56);
assert.equal(N("43,000"), 43000); assert.equal(N("1,234,567"), 1234567); assert.equal(N("1.234.567"), 1234567); assert.equal(N("0.0123"), 0.0123); assert.ok(Number.isNaN(N("abc")) && Number.isNaN(N("12."))); ok("numeri inglesi e italiani, con migliaia e decimali");
const L = tv.leggiTesto;
assert.deepEqual(L("NVDA Crossing 130.77"), { t: "NVDA", liv: 130.77 }); ok("testo di default: «NVDA Crossing 130.77»");
assert.deepEqual(L("NASDAQ:NVDA Crossing 1,130.50"), { t: "NASDAQ:NVDA", liv: 1130.5 }); ok("con borsa e migliaia");
assert.deepEqual(L("ENI Attraversamento 14,2"), { t: "ENI", liv: 14.2 }); ok("interfaccia italiana: decimali con la virgola");
assert.deepEqual(L("Alert: AAPL Crossing Up 190.5\nscattato"), { t: "AAPL", liv: 190.5 }); ok("parole iniziali ignorate, andata a capo");
assert.deepEqual(L("BRK.B Crossing 450"), { t: "BRK.B", liv: 450 }); ok("simbolo con punto");
assert.equal(L("ciao a tutti"), null); assert.equal(L("NVDA senza numero"), null); assert.equal(L(""), null); ok("testo senza titolo o senza livello: non riconosciuto");
assert.deepEqual(L("MIL:ENI"), { t: "MIL:ENI", liv: null }); ok("con borsa esplicita il livello può mancare");
const rs = (x) => tv.risolviSenzaBorsa(x, db);
sq.exec("INSERT INTO punteggi VALUES ('ENI.MI'), ('AAPL'), ('BOTH'), ('BOTH.MI')");
assert.equal((await rs("ENI")).ticker, "ENI.MI"); assert.equal((await rs("AIR")).ticker, "AIR.PA"); assert.equal((await rs("AAPL")).ticker, "AAPL"); ok("senza borsa: risolto con l'universo del portale (ENI→ENI.MI, AIR→AIR.PA)");
assert.equal((await rs("BOTH")).ok, false); assert.equal((await rs("DUP")).ok, false); ok("senza borsa e ambiguo: da verificare");
assert.equal((await rs("NVDA")).ticker, "NVDA"); assert.equal((await rs("BRK.B")).ticker, "BRK-B"); ok("fuori universo ma di forma USA: accettato");
assert.equal((await rs("SPOTIFY1")).ok, false); ok("fuori universo e di forma dubbia: da verificare");

// ── Lettura del corpo ──
const K = "a".repeat(48);
assert.equal(tv.leggiCorpo("non json", null).stato, 403); assert.equal(tv.leggiCorpo("non json", "a".repeat(48)).stato, 400); ok("testo non riconosciuto: senza token 403, con token 400");
const tl = tv.leggiCorpo("NVDA Crossing 130.77", "a".repeat(48)); assert.ok(tl.ok && tl.dati.t === "NVDA" && tl.dati.liv === 130.77 && tl.dati.libero); ok("testo di default accettato col token nell'URL");
assert.equal(tv.leggiCorpo("NVDA Crossing 130.77", null).stato, 403); ok("testo di default senza token → 403");
assert.equal(tv.leggiCorpo(JSON.stringify({ t: "NASDAQ:AAPL" }), null).stato, 403); ok("senza token → 403");
assert.equal(tv.leggiCorpo(JSON.stringify({ k: "corto", t: "X" }), null).stato, 403); ok("token malformato → 403");
assert.equal(tv.leggiCorpo(JSON.stringify({ k: K, t: "X", liv: "abc" }), null).stato, 400); ok("livello non numerico → 400");
assert.equal(tv.leggiCorpo(JSON.stringify({ k: K, t: "X", liv: -5 }), null).stato, 400); ok("livello negativo → 400");
assert.equal(tv.leggiCorpo("x".repeat(3000), null).stato, 413); ok("corpo troppo lungo → 413");
const c1 = tv.leggiCorpo(JSON.stringify({ t: "NASDAQ:AAPL", liv: "123.4" }), K); assert.ok(c1.ok && c1.dati.k === K && c1.dati.liv === 123.4); ok("token nell'URL e livello come stringa numerica");

// ── Worker con Access e GitHub simulati ──
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "k1", alg: "RS256", use: "sig" };
const b64url = (b) => Buffer.from(b).toString("base64url");
const firma = async (payload) => { const h = b64url(JSON.stringify({ alg: "RS256", kid: "k1" })), p = b64url(JSON.stringify(payload));
  return `${h}.${p}.${b64url(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(`${h}.${p}`)))}`; };
const DOM = "team.cloudflareaccess.com", AUD = "aud1";
const repo = new Map(); const sha = (t) => "s" + t.length + "_" + [...t].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 1e9, 7);
const put = [];
repo.set("data/watchlist.json", JSON.stringify({ updated: "x", entries: [{ ticker: "AAA", levels: {}, origin: "auto" }] }, null, 2) + "\n");
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.pathname.includes("/cdn-cgi/access/certs")) return new Response(JSON.stringify({ keys: [jwk] }));
  const p = u.pathname.replace("/repos/Logg84/monitor-trading-marco/contents/", "");
  if (!init.method || init.method === "GET") { const t = repo.get(p); return t === undefined ? new Response("{}", { status: 404 }) : new Response(JSON.stringify({ sha: sha(t), content: aB64(t) })); }
  const b = JSON.parse(init.body); const att = repo.get(p);
  if (att !== undefined && b.sha !== sha(att)) return new Response("{}", { status: 409 });
  const t = daB64(b.content); repo.set(p, t); put.push({ p, msg: b.message }); return new Response(JSON.stringify({ content: { sha: sha(t) } }));
};
const env = { ACCESS_TEAM_DOMAIN: DOM, ACCESS_AUD: AUD, ADMIN_EMAILS: "admin@x.it", PRIVATE_REPO_TOKEN: "tok", DB: db, ASSETS: { fetch: async () => new Response("{}") } };
const ctx = { waitUntil() {} };
const chiama = async (path, email, { metodo = "GET", body, origin, testo } = {}) => {
  const headers = { "content-type": "application/json" };
  if (email) headers["cf-access-jwt-assertion"] = await firma({ iss: `https://${DOM}`, aud: [AUD], exp: Math.floor(Date.now() / 1000) + 600, email });
  if (origin) headers.origin = origin;
  return worker.fetch(new Request("https://x.dev" + path, { method: metodo, headers, body: testo !== undefined ? testo : body ? JSON.stringify(body) : undefined }), env, ctx);
};
const A = "admin@x.it";

// Token: solo l'amministratore in fase di prova
let r = await chiama("/api/tv/token", A); let j = await r.json();
assert.ok(j.disponibile === true && j.attivo === false); ok("admin: funzione disponibile, nessun token");
await ut.richiedi(db, { email: "luca@x.it", nome: "Luca Bianchi" }); await ut.approva(db, "luca@x.it");
r = await chiama("/api/tv/token", "luca@x.it"); j = await r.json(); assert.equal(j.disponibile, false); ok("utente comune: funzione non disponibile in fase di prova");
r = await chiama("/api/tv/token", "luca@x.it", { metodo: "POST", body: { azione: "genera" } }); assert.equal(r.status, 403); ok("utente comune: non può generare il token");
r = await chiama("/api/tv/livelli", "luca@x.it"); j = await r.json(); assert.deepEqual(j, { disponibile: false, livelli: [] }); ok("utente comune: nessun livello");
assert.equal((await chiama("/api/tv/token", null)).status, 401); ok("senza login → 401");
r = await chiama("/api/tv/token", A, { metodo: "POST", body: { azione: "genera" }, origin: "https://evil.test" }); assert.equal(r.status, 403); ok("origine diversa → 403");
r = await chiama("/api/tv/token", A, { metodo: "POST", body: { azione: "genera" } }); j = await r.json();
assert.ok(r.status === 200 && /^[0-9a-f]{48}$/.test(j.token) && j.url === `https://x.dev/api/tv/webhook?k=${j.token}`); const T = j.token; ok("admin genera il token: URL pronto da incollare");
const riga = sq.prepare("SELECT hash FROM tv_token WHERE email='admin@x.it'").get(); assert.ok(riga.hash.length === 64 && riga.hash !== T); ok("nel database resta solo l'impronta del token");
r = await chiama("/api/tv/token", A); j = await r.json(); assert.ok(j.attivo === true && j.creato && !("token" in j)); ok("il token non è più recuperabile");

// Webhook (senza login)
const hook = (testo, k = T) => chiama(`/api/tv/webhook${k ? "?k=" + k : ""}`, null, { metodo: "POST", testo });
assert.equal((await chiama("/api/tv/webhook", null)).status, 405); ok("webhook: GET → 405");
r = await hook(JSON.stringify({ t: "NASDAQ:AAPL", liv: 190.5 }), "b".repeat(48)); assert.equal(r.status, 403); assert.equal(sq.prepare("SELECT COUNT(*) n FROM tv_livelli").get().n, 0); ok("token sbagliato: 403 e nessuna scrittura");
r = await hook(JSON.stringify({ t: "NASDAQ:AAPL", liv: 190.5 })); j = await r.json(); assert.ok(r.status === 200 && j.ticker === "AAPL" && j.stato === "ok"); ok("allert valido registrato (token nell'URL)");
r = await hook(JSON.stringify({ k: T, t: "MIL:ENI", liv: "14.2" }), ""); assert.equal(r.status, 200); ok("allert valido registrato (token nel messaggio)");
r = await hook(JSON.stringify({ t: "TSX:RY", liv: 100 })); j = await r.json(); assert.ok(r.status === 200 && j.stato === "da_verificare"); ok("borsa non riconosciuta: salvato «da verificare»");
r = await hook(JSON.stringify({ t: "NASDAQ:AAPL", liv: 195 })); assert.equal(r.status, 200);
let q = sq.prepare("SELECT livello, n FROM tv_livelli WHERE ticker='AAPL'").get(); assert.ok(q.livello === 195 && q.n === 2); ok("secondo allert sullo stesso titolo: livello aggiornato, una sola riga");
r = await hook(JSON.stringify({ t: "NASDAQ:AAPL" })); q = sq.prepare("SELECT livello FROM tv_livelli WHERE ticker='AAPL'").get(); assert.equal(q.livello, 195); ok("allert senza livello: il livello precedente resta");
assert.equal(put.length, 0); ok("il webhook non scrive nulla sul repo privato");

// Revisione manuale: gli allert nuovi restano «in attesa» finché non li accetti
const rev = (corpo, utente = A) => chiama("/api/tv/revisione", utente, { metodo: "POST", body: corpo });
r = await chiama("/api/tv/livelli", A); j = await r.json(); assert.ok(j.livelli.length >= 3 && j.livelli.every((x) => x.revisione === "in_attesa")); ok("allert nuovi: in attesa di conferma");
r = await chiama("/api/dati/watchlist", A); j = await r.json(); assert.ok(!j.dati.entries.some((e) => e.ticker === "AAPL" || e.ticker === "ENI.MI")); assert.equal(put.length, 0); ok("in attesa: nulla entra nella watchlist, nessun commit");
assert.equal((await rev({ azione: "accetta", ticker: "TSX:RY" })).status, 400); ok("«da verificare» senza simbolo Yahoo: non si accetta");
assert.equal((await rev({ azione: "accetta", ticker: "AAPL" })).status, 200); assert.equal((await rev({ azione: "accetta", ticker: "ENI.MI" })).status, 200); assert.equal((await rev({ azione: "rifiuta", ticker: "TSX:RY" })).status, 200); ok("accetta e rifiuta");
assert.equal((await rev({ azione: "accetta", ticker: "NOPE" })).status, 404); assert.equal((await rev({ azione: "boh" })).status, 400); assert.equal((await rev({ azione: "accetta" })).status, 400); ok("titolo inesistente 404, azione o titolo mancanti 400");
assert.equal((await chiama("/api/tv/revisione", A)).status, 405); assert.equal((await chiama("/api/tv/revisione", null, { metodo: "POST", body: {} })).status, 401); assert.equal((await rev({ azione: "accetta", ticker: "AAPL" }, null)).status, 401);
assert.equal((await chiama("/api/tv/revisione", A, { metodo: "POST", body: { azione: "accetta", ticker: "AAPL" }, origin: "https://evil.test" })).status, 403); ok("revisione: GET 405, senza login 401, origine diversa 403");

// Coda → watchlist con UN solo commit, alla prima lettura
r = await chiama("/api/dati/watchlist", A); j = await r.json();
const tick = j.dati.entries.map((e) => e.ticker).sort(); assert.deepEqual(tick, ["AAA", "AAPL", "ENI.MI"]); ok("alla lettura della watchlist le voci TradingView entrano (da verificare escluse)");
assert.equal(put.length, 1); assert.ok(put[0].msg.includes("+2 da TradingView")); ok("un solo commit per tutte le voci");
const voce = j.dati.entries.find((e) => e.ticker === "AAPL"); assert.ok(voce.origin === "manual" && voce.notes.includes("TradingView") && !Object.keys(voce.levels).length); ok("voce manuale con nota; i livelli personali L1-L3 restano vuoti");
r = await chiama("/api/dati/watchlist", A); await r.json(); assert.equal(put.length, 1); ok("seconda lettura: nessun nuovo commit");
r = await chiama("/api/tv/livelli", A); j = await r.json();
const liv = Object.fromEntries(j.livelli.map((x) => [x.ticker, x])); assert.ok(j.disponibile && liv.AAPL.livello === 195 && liv["ENI.MI"].livello === 14.2 && liv["TSX:RY"].stato === "da_verificare"); ok("/api/tv/livelli: livelli e simboli da verificare");
// titolo già in watchlist e allert successivo: nessun commit, livello aggiornato in D1
await hook(JSON.stringify({ t: "NASDAQ:AAPL", liv: 200 })); r = await chiama("/api/dati/watchlist", A); await r.json(); assert.equal(put.length, 1); ok("allert su titolo già in watchlist: nessun commit");

// Titolo tolto dall'utente e poi di nuovo in allert: rientra (e esce da «esclusi»)
repo.set("data/users/luca-bianchi/watchlist.json", JSON.stringify({ updated: "x", entries: [], esclusi: ["MSFT"] }, null, 2) + "\n");
env.TV_APERTO = "1";
r = await chiama("/api/tv/token", "luca@x.it", { metodo: "POST", body: { azione: "genera" } }); j = await r.json(); assert.equal(r.status, 200); const TL = j.token; ok("TV_APERTO=1: anche gli utenti abilitati generano il token");
r = await hook(JSON.stringify({ t: "NASDAQ:MSFT", liv: 400 }), TL); assert.equal(r.status, 200);
assert.equal((await rev({ azione: "accetta", ticker: "MSFT" }, "admin@x.it")).status, 404); ok("la revisione tocca solo i propri allert (l'amministratore non vede quelli di un altro)");
assert.equal((await rev({ azione: "accetta", ticker: "MSFT" }, "luca@x.it")).status, 200);
r = await chiama("/api/dati/watchlist", "luca@x.it"); j = await r.json();
assert.ok(j.dati.entries.some((e) => e.ticker === "MSFT")); assert.deepEqual(j.dati.esclusi, []); ok("utente: la voce entra nella SUA watchlist e esce da «esclusi»");
assert.ok(!JSON.parse(repo.get("data/watchlist.json")).entries.some((e) => e.ticker === "MSFT")); ok("la watchlist dell'amministratore non è toccata");
r = await chiama("/api/tv/livelli", A); j = await r.json(); assert.ok(!j.livelli.some((x) => x.ticker === "MSFT")); ok("i livelli di un utente non compaiono a un altro");
// utente disattivato: il token non vale più
await ut.rimuovi(db, "luca@x.it");
r = await hook(JSON.stringify({ t: "NASDAQ:NVDA", liv: 100 }), TL); assert.equal(r.status, 403); ok("utente disattivato: il webhook rifiuta il suo token");
env.TV_APERTO = "0"; r = await hook(JSON.stringify({ t: "NASDAQ:NVDA", liv: 100 }), TL); assert.equal(r.status, 403); ok("TV_APERTO spento: il token di un utente comune non vale");

// Rigenera e revoca
r = await chiama("/api/tv/token", A, { metodo: "POST", body: { azione: "genera" } }); j = await r.json(); const T2 = j.token;
assert.notEqual(T2, T); assert.equal((await hook(JSON.stringify({ t: "NASDAQ:KO" }), T)).status, 403); assert.equal((await hook(JSON.stringify({ t: "NASDAQ:KO" }), T2)).status, 200); ok("rigenerando, il vecchio token smette di funzionare");
await chiama("/api/tv/token", A, { metodo: "POST", body: { azione: "revoca" } }); assert.equal((await hook(JSON.stringify({ t: "NASDAQ:KO" }), T2)).status, 403); ok("revoca: il token non vale più");

// Testo di default di TradingView (senza JSON): titolo e livello dal testo, borsa dall'universo
sq.prepare("DELETE FROM tv_uso").run();
r = await chiama("/api/tv/token", A, { metodo: "POST", body: { azione: "genera" } }); const T4 = (await r.json()).token;
r = await hook("ENI Crossing 14,25", T4); j = await r.json(); assert.ok(r.status === 200 && j.ticker === "ENI.MI" && j.stato === "ok"); ok("testo di default: ENI → ENI.MI col livello 14,25");
q = sq.prepare("SELECT livello FROM tv_livelli WHERE ticker='ENI.MI'").get(); assert.equal(q.livello, 14.25);
r = await hook("NVDA Crossing 130.77", T4); j = await r.json(); assert.ok(r.status === 200 && j.ticker === "NVDA" && j.stato === "ok"); ok("testo di default: titolo USA fuori universo accettato");
r = await hook("DUP Crossing 10", T4); j = await r.json(); assert.ok(r.status === 200 && j.stato === "da_verificare"); ok("testo di default: titolo ambiguo salvato «da verificare»");
r = await hook("ciao a tutti", T4); assert.equal(r.status, 400); ok("testo senza titolo né livello: 400, nulla di scritto");
r = await hook("NVDA Crossing 130.77", ""); assert.equal(r.status, 403); ok("testo di default senza token: 403");

// Revisione: simbolo Yahoo, rifiutato che resta ignorato, accetta/rifiuta tutti, ripristino
r = await rev({ azione: "accetta", ticker: "DUP", y: "dup.pa" }); assert.equal(r.status, 200);
q = sq.prepare("SELECT stato, revisione, livello FROM tv_livelli WHERE ticker='DUP.PA' AND email='admin@x.it'").get(); assert.ok(q.stato === "ok" && q.revisione === "accettato" && q.livello === 10); assert.equal(sq.prepare("SELECT COUNT(*) n FROM tv_livelli WHERE ticker='DUP' AND email='admin@x.it'").get().n, 0); ok("da verificare accettato col simbolo Yahoo: la voce passa al simbolo corretto");
assert.equal((await rev({ azione: "accetta", ticker: "NVDA", y: "../x" })).status, 400); ok("simbolo Yahoo non valido: rifiutato");
await rev({ azione: "rifiuta", ticker: "NVDA" }); await hook("NVDA Crossing 140", T4);
q = sq.prepare("SELECT revisione, livello, n FROM tv_livelli WHERE ticker='NVDA' AND email='admin@x.it'").get(); assert.ok(q.revisione === "rifiutato" && q.livello === 140 && q.n >= 2); ok("rifiutato resta rifiutato anche se TradingView continua a inviare allert");
await rev({ azione: "ripristina", ticker: "NVDA" }); assert.equal(sq.prepare("SELECT revisione FROM tv_livelli WHERE ticker='NVDA' AND email='admin@x.it'").get().revisione, "in_attesa"); ok("ripristino: torna in attesa");
await hook("ZZZ9 Crossing 5", T4); assert.equal(sq.prepare("SELECT stato FROM tv_livelli WHERE ticker='ZZZ9'").get().stato, "da_verificare");
await rev({ azione: "accetta_tutti" });
assert.equal(sq.prepare("SELECT revisione FROM tv_livelli WHERE ticker='NVDA' AND email='admin@x.it'").get().revisione, "accettato"); assert.equal(sq.prepare("SELECT revisione FROM tv_livelli WHERE ticker='ZZZ9'").get().revisione, "in_attesa"); ok("accetta tutti: solo i simboli riconosciuti, «da verificare» resta in lista");
await rev({ azione: "rifiuta_tutti" }); assert.equal(sq.prepare("SELECT revisione FROM tv_livelli WHERE ticker='ZZZ9'").get().revisione, "rifiutato"); assert.equal(sq.prepare("SELECT revisione FROM tv_livelli WHERE ticker='NVDA' AND email='admin@x.it'").get().revisione, "accettato"); ok("rifiuta tutti: solo quelli in attesa");
// una voce accettata entra nella watchlist alla lettura successiva
r = await chiama("/api/dati/watchlist", A); j = await r.json(); assert.ok(j.dati.entries.some((e) => e.ticker === "NVDA") && j.dati.entries.some((e) => e.ticker === "DUP.PA")); assert.ok(!j.dati.entries.some((e) => e.ticker === "ZZZ9")); ok("accettati entrano nella watchlist, rifiutati no");

// Limite giornaliero
r = await chiama("/api/tv/token", A, { metodo: "POST", body: { azione: "genera" } }); const T3 = (await r.json()).token;
sq.prepare("INSERT OR REPLACE INTO tv_uso (email, giorno, n) VALUES ('admin@x.it', ?, ?)").run(new Date().toISOString().slice(0, 10), tv.MAX_AL_GIORNO);
assert.equal((await hook(JSON.stringify({ t: "NASDAQ:PEP" }), T3)).status, 429); ok("oltre il limite giornaliero → 429");
console.log("TUTTO OK");
