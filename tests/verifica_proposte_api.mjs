// /api/proposte: lettura per gli abilitati, gestione solo amministratore; tabella assente → vuoto; ultimo giro e storico.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/worker.js";
import { ENV_ACCESSO, ADMIN, accesso } from "./_accesso.mjs";

const ok = (n) => console.log("✓ " + n);
const db = new DatabaseSync(":memory:");
const stm = (sql, a = []) => ({ bind: (...b) => stm(sql, b), run: async () => { db.prepare(sql).run(...a); return { success: true }; },
  all: async () => ({ results: db.prepare(sql).all(...a).map((r) => ({ ...r })) }),
  first: async () => { const r = db.prepare(sql).get(...a); return r ? { ...r } : null; } });
const env = { ...ENV_ACCESSO, DB: { prepare: (s) => stm(s), batch: async (l) => { for (const s of l) await s.run(); return []; } } };
const chiama = async (email) => worker.fetch(new Request("https://x/api/proposte", { headers: await accesso(email) }), env, {});

assert.equal((await chiama(null)).status, 401); ok("senza login: 401");
assert.equal((await chiama("altro@x.it")).status, 403); ok("utente non amministratore: 403");
let r = await chiama(ADMIN);
assert.equal(r.status, 200); assert.deepEqual(await r.json(), { esiti: null, scanner: null, data: null, run_utc: null, righe: [], storico: [], aggiunti: [], candidati: [], admin: true }); ok("tabella assente: vuoto");
db.exec("CREATE TABLE proposte (data TEXT, livello TEXT, ticker TEXT, punti INTEGER, stato TEXT, extra TEXT, run_utc TEXT)");
const ins = db.prepare("INSERT INTO proposte VALUES (?,?,?,?,?,?,?)");
ins.run("2027-01-04", "core", "AAA", 5, "proposta", '{"prezzo":1}', "x");
ins.run("2027-01-05", "core", "BBB", 2, "fuori zona", "rotto", "y");
const j = await (await chiama(ADMIN)).json();
assert.deepEqual(j.righe.map((x) => x.ticker), ["BBB"]); assert.deepEqual(j.storico.map((x) => [x.ticker, x.prezzo]), [["AAA", 1]]); ok("ultimo giro + storico delle proposte");

const scrivi = async (email, corpo, tipo = "application/json") => worker.fetch(new Request("https://x/api/proposte/universo", { method: "POST", headers: { ...(await accesso(email)), "content-type": tipo }, body: JSON.stringify(corpo) }), env, {});
assert.equal((await scrivi("altro@x.it", { ticker: "ANT", azione: "aggiungi" })).status, 403);
assert.equal((await scrivi(ADMIN, { ticker: "ANT", azione: "aggiungi" }, "text/plain")).status, 415);
assert.equal((await scrivi(ADMIN, { ticker: "<x>", azione: "aggiungi" })).status, 400);
assert.equal((await scrivi(ADMIN, { ticker: " tsla ", azione: "aggiungi" })).status, 200);
assert.deepEqual((await (await chiama(ADMIN)).json()).aggiunti, ["TSLA"]);
await scrivi(ADMIN, { ticker: "TSLA", azione: "togli" });
assert.deepEqual((await (await chiama(ADMIN)).json()).aggiunti, []); ok("elenco del lungo: aggiungi e togli solo per l'amministratore");

db.prepare("INSERT INTO utenti (email, uid, nome, creato, attivo) VALUES (?,?,?,?,1)").run("altro@x.it", "altro", "Altro", "2027-01-01");   // utente abilitato non amministratore
await scrivi(ADMIN, { ticker: "TSLA", azione: "aggiungi" });
const u = await chiama("altro@x.it"); assert.equal(u.status, 200);
const ju = await u.json(); assert.equal(ju.admin, false); assert.deepEqual(ju.aggiunti, []); assert.deepEqual(ju.candidati, []); assert.deepEqual(ju.righe.map((x) => x.ticker), ["BBB"]);
assert.equal((await scrivi("altro@x.it", { ticker: "ANT", azione: "aggiungi" })).status, 403);
assert.equal((await worker.fetch(new Request("https://x/api/proposte/riassunto?t=BBB", { headers: await accesso("altro@x.it") }), env, {})).status, 403);
ok("utente abilitato: sola lettura, senza elenco di gestione né riassunto AI");

db.exec("CREATE TABLE scanner_esiti (id INTEGER PRIMARY KEY, json TEXT)");
db.prepare("INSERT INTO scanner_esiti VALUES (1, ?)").run('{"chiusi":2}');
assert.deepEqual((await (await chiama(ADMIN)).json()).scanner, { chiusi: 2 });
assert.equal((await (await chiama("altro@x.it")).json()).scanner, null); ok("riepilogo dello scanner: solo amministratore");
