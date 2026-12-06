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

// ── Lettura del corpo ──
const K = "a".repeat(48);
assert.equal(tv.leggiCorpo("non json", null).stato, 400); ok("corpo non JSON → 400");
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

// Limite giornaliero
r = await chiama("/api/tv/token", A, { metodo: "POST", body: { azione: "genera" } }); const T3 = (await r.json()).token;
sq.prepare("INSERT OR REPLACE INTO tv_uso (email, giorno, n) VALUES ('admin@x.it', ?, ?)").run(new Date().toISOString().slice(0, 10), tv.MAX_AL_GIORNO);
assert.equal((await hook(JSON.stringify({ t: "NASDAQ:PEP" }), T3)).status, 429); ok("oltre il limite giornaliero → 429");
console.log("TUTTO OK");
