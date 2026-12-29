// /api/proposte: solo amministratore; tabella assente → vuoto; ultimo giro e storico.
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
assert.equal(r.status, 200); assert.deepEqual(await r.json(), { data: null, run_utc: null, righe: [], storico: [] }); ok("tabella assente: vuoto");
db.exec("CREATE TABLE proposte (data TEXT, livello TEXT, ticker TEXT, punti INTEGER, stato TEXT, extra TEXT, run_utc TEXT)");
const ins = db.prepare("INSERT INTO proposte VALUES (?,?,?,?,?,?,?)");
ins.run("2027-01-04", "core", "AAA", 5, "proposta", '{"prezzo":1}', "x");
ins.run("2027-01-05", "core", "BBB", 2, "fuori zona", "rotto", "y");
const j = await (await chiama(ADMIN)).json();
assert.deepEqual(j.righe.map((x) => x.ticker), ["BBB"]); assert.deepEqual(j.storico.map((x) => [x.ticker, x.prezzo]), [["AAA", 1]]); ok("ultimo giro + storico delle proposte");
