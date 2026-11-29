// Test senza rete del Worker: asset e motore AI simulati.
import assert from "node:assert/strict";
import worker, { costruisciPrompt, descriviFond, SYSTEM } from "../src/worker.js";
import { ENV_ACCESSO, accesso } from "./_accesso.mjs";

const index = { aggiornato: "2026-11-02T20:00:00+00:00",
  titoli: { AAA: { ath: 200, ath_data: "2021-11-05", dist_ath: -0.6, ultimo: 80 } },
  basi: [{ chiave: "AAA|1D", stato: "in_range", bottom: 60, top: 90, ampiezza: 0.5, barre: 100, ultimo: 80, swing_minimi: 3, swing_massimi: 3, calo: 0.4 }] };
const fond = { aggiornato: "2026-11-02", dati: { trailingPE: 12, profitMargins: 0.2, currency: "GBp", financialCurrency: "USD", totalDebt: 5.5e9, bilancio_annuale: { ricavi: { 2025: 7.5e9, 2024: 7.1e9 } } } };
let chiamateAI = 0, ultimoPrompt = "", ultimoContenuto = null;
const env = {
  ...ENV_ACCESSO, AI_VISION: "true", AI_KEY: "k", AI_BASE_URL: "https://ai.test/v1", AI_MODEL: "m",
  ASSETS: { fetch: async (req) => {
    const p = new URL(req.url).pathname;
    if (p === "/data/index.json") return new Response(JSON.stringify(index));
    if (p === "/data/fond/AAA.json") return new Response(JSON.stringify(fond));
    return new Response("nope", { status: 404 });
  } },
};
globalThis.fetch = async (url, init) => {
  chiamateAI++; ultimoContenuto = JSON.parse(init.body).messages[1].content; ultimoPrompt = typeof ultimoContenuto === "string" ? ultimoContenuto : ultimoContenuto[0].text;
  assert.equal(init.headers.Authorization, "Bearer k");
  return new Response(JSON.stringify({ choices: [{ message: { content: "<think>ragiono</think>TECNICA\nok" } }] }));
};
const ctx = { waitUntil() {} };
// utente = email con cui si entra da Access; null → nessun login. (Senza D1 la porta degli abilitati non si applica.)
const post = async (body, utente = "admin@x.it", method = "POST") => worker.fetch(new Request("https://x.dev/api/analisi", {
  method, headers: { ...(await accesso(utente)), "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body) : undefined }), env, ctx);
const ok = (n) => console.log("✓ " + n);

assert.equal((await post({ ticker: "AAA" }, null)).status, 401); ok("senza login → 401");
assert.equal((await post({ ticker: "AAA" }, "admin@x.it", "GET")).status, 405); ok("GET → 405");
assert.equal((await post({ ticker: "ZZZ" })).status, 404); ok("ticker sconosciuto → 404");
assert.equal(chiamateAI, 0); ok("nessuna chiamata AI per richieste rifiutate");
const r = await post({ ticker: "AAA" });
const j = await r.json();
assert.equal(r.status, 200); assert.equal(j.testo, "TECNICA\nok"); assert.equal(j.fondamentali, true); ok("richiesta valida → testo");
assert.ok(ultimoPrompt.includes("range 60–90") && ultimoPrompt.includes("ATH 200") && ultimoPrompt.includes("trailingPE") && ultimoPrompt.includes("5.50 mld USD") && ultimoPrompt.includes("2025: 7.50 mld USD") && ultimoPrompt.includes("profitMargins: 20.0%") && ultimoPrompt.includes("GBp")); ok("il prompt contiene range, ATH e fondamentali");
const png = "data:image/png;base64,iVBORw0KGgo=";
await post({ ticker: "AAA", rigenera: true, immagini: [{ tf: "1D", img: png }, { tf: "1W", img: png }, { tf: "1D", img: png }, { tf: "1D", img: "javascript:alert(1)" }] });
assert.ok(Array.isArray(ultimoContenuto) && ultimoContenuto.length === 3 && ultimoContenuto[1].type === "image_url"); ok("max 2 immagini valide allegate");
await post({ ticker: "AAA", rigenera: true, immagini: [{ tf: "1D", img: "https://evil.test/x.png" }] });
assert.equal(typeof ultimoContenuto, "string"); ok("immagini non in data URL scartate");
// Profilo (cosa fa l'azienda / l'ETF): prima sezione dell'analisi, solo dalla descrizione presente nei dati
{
  const azienda = { currency: "EUR", longName: "Alfa SpA", quoteType: "EQUITY", country: "Italy", longBusinessSummary: "Alfa designs and sells luxury knitwear worldwide.", dividendYield: 1.53, payoutRatio: 0.4 };
  const d = descriviFond(azienda);
  assert.ok(d.includes("PROFILO — descrizione dell'attività") && d.includes("Alfa designs and sells luxury knitwear") && d.includes("paese dell'emittente: Italy")); ok("il profilo dell'azienda entra nel prompt");
  assert.ok(d.includes("dividendYield: 1.53%") && !d.includes("153")); ok("dividendYield già in % non viene moltiplicato per 100");
  assert.ok(d.includes("payoutRatio: 40.0%")); ok("le frazioni restano in percentuale (payoutRatio)");
  const etf = descriviFond({ currency: "EUR", quoteType: "ETF", category: "Large Blend", fundFamily: "Acme AM", totalAssets: 2.5e9, longBusinessSummary: "The fund tracks the Acme 100 index." });
  assert.ok(etf.includes("(fondo indicizzato quotato)") && etf.includes("categoria del fondo: Large Blend") && etf.includes("emittente del fondo: Acme AM") && etf.includes("tracks the Acme 100 index") && etf.includes("patrimonio gestito dal fondo (totalAssets): 2.50 mld EUR")); ok("ETF: tipo, categoria, emittente, dimensione e descrizione");
  const pe = costruisciPrompt("BBB", index.basi, null, null);
  assert.ok(pe.includes("profilo compreso") && pe.includes("PROFILO")); ok("senza dati il prompt dice di dichiarare il profilo non disponibile");
  assert.ok(SYSTEM.indexOf("PROFILO, TECNICA, FONDAMENTALE") > 0 && SYSTEM.includes("SOLO dalla descrizione del profilo") && SYSTEM.includes("non completarlo")); ok("istruzioni: PROFILO per primo, solo dai dati, mai dalla memoria");
}
const p2 = costruisciPrompt("BBB", index.basi, null, null);
assert.ok(p2.includes("NON DISPONIBILI") && p2.includes("ATH non disponibile")); ok("senza fondamentali/ATH lo dichiara");
await post({ ticker: "AAA", rigenera: true, immagini: [{ tf: "1D", img: png }] });
env.AI_VISION = "false";
await post({ ticker: "AAA", rigenera: true, immagini: [{ tf: "1D", img: png }] });
assert.equal(typeof ultimoContenuto, "string"); ok("modello senza visione: le immagini non vengono inviate");
env.AI_VISION = "true";
const env2 = { ...env, AI_KEY: "" };
assert.equal((await worker.fetch(new Request("https://x.dev/api/analisi", { method: "POST", body: "{}" }), env2, ctx)).status, 503); ok("senza chiave → 503");
// titolo senza base di accumulo: la spiegazione parte dalla riga dello screening (D1)
const riga = { ticker: "CCC", data: "2026-11-06", segnale: "—", punti: 3, extra: JSON.stringify({ Prezzo: 12.5, RSI: 33, "DD%": -41, Settore: "Tech", Interno: "x" }) };
env.DB = { prepare: (q) => ({ bind: (...a) => ({ first: async () => (q.includes("WHERE") ? (a[1] === "CCC" ? riga : null) : null) }), first: async () => "2026-11-06" }) };
const rc = await post({ ticker: "CCC" }); const jc = await rc.json();
assert.equal(rc.status, 200); assert.equal(jc.aggiornato, "2026-11-06"); assert.ok(ultimoPrompt.includes("NON c'è una base") && ultimoPrompt.includes("RSI: 33") && !ultimoPrompt.includes("Interno")); ok("titolo senza base: prompt dallo screening, solo colonne note");
assert.equal((await post({ ticker: "NOPE" })).status, 404); ok("titolo assente anche dallo screening → 404");
assert.equal((await post({ ticker: "A'; DROP" })).status, 404); ok("ticker con caratteri strani → 404");
delete env.DB;
const st = await worker.fetch(new Request("https://x.dev/data/index.json"), env, ctx);
assert.equal(st.status, 200); ok("altri percorsi → file statici");
globalThis.fetch = async () => new Response("err", { status: 429 });
assert.equal((await post({ ticker: "AAA", rigenera: true })).status, 502); ok("errore del motore AI → 502 senza crash");
console.log("\nTUTTI I CHECK PASSATI (verifica_worker)");
