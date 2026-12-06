// Allert di TradingView → portale (webhook). Ogni utente ha un token personale; l'allert crea (o aggiorna) un livello nella sua
// watchlist personale. Il webhook scrive SOLO in D1 e risponde subito (TradingView aspetta pochi secondi); la voce entra nel file
// della watchlist (repo privato) in un unico commit quando l'utente apre la pagina Watchlist (`applicaInCoda`).
// `chiusura` / `data_chiusura`: ultima chiusura del titolo, scritta in D1 dal giro serale di bases.yml (basewatch/prezzi_tv.py).
// Informativo: nessun calcolo, nessun punteggio. Fase di prova: abilitato solo l'amministratore finché TV_APERTO non è «1».

const TICKER = /^[A-Z0-9][A-Z0-9.\-=^]{0,14}$/;
export const MAX_AL_GIORNO = 600, MAX_CORPO = 2000, MAX_VOCI_PER_COMMIT = 100;
const norm = (e) => String(e || "").trim().toLowerCase();
const adminDi = (env) => String((env && env.ADMIN_EMAILS) || "").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);

let pronto = false;
export async function schema(db) {
  if (pronto) return;
  await db.batch([
    // Token personale: si conserva solo l'impronta SHA-256, il token in chiaro si mostra una volta sola.
    db.prepare("CREATE TABLE IF NOT EXISTS tv_token (email TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, creato TEXT NOT NULL)"),
    // Coda + livelli: una riga per (persona, titolo). `applicato` = la voce è già stata aggiunta alla watchlist personale.
    // stato 'ok' = simbolo Yahoo riconosciuto; 'da_verificare' = borsa non riconosciuta (mai inventare un suffisso).
    db.prepare("CREATE TABLE IF NOT EXISTS tv_livelli (email TEXT NOT NULL, ticker TEXT NOT NULL, livello REAL, stato TEXT NOT NULL DEFAULT 'ok', raw TEXT, aggiornato TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1, applicato INTEGER NOT NULL DEFAULT 0, chiusura REAL, data_chiusura TEXT, PRIMARY KEY (email, ticker))"),
    db.prepare("CREATE TABLE IF NOT EXISTS tv_uso (email TEXT NOT NULL, giorno TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (email, giorno))"),
  ]);
  pronto = true;
}
export const _azzeraSchema = () => { pronto = false; };

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const impronta = async (token) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(token))));
export const nuovoToken = () => hex(crypto.getRandomValues(new Uint8Array(24)));   // 48 caratteri esadecimali

/** Chi può usare la funzione: l'amministratore sempre; gli altri utenti attivi solo con TV_APERTO=1. */
export async function abilitato(db, env, email) {
  const e = norm(email);
  if (adminDi(env).includes(e)) return true;
  if (String((env && env.TV_APERTO) || "") !== "1") return false;
  const u = await db.prepare("SELECT attivo FROM utenti WHERE email=?").bind(e).first().catch(() => null);
  return Boolean(u && u.attivo);
}

export async function statoToken(db, email) {
  await schema(db);
  const r = await db.prepare("SELECT creato FROM tv_token WHERE email=?").bind(norm(email)).first();
  return { attivo: Boolean(r), creato: r ? r.creato : null };
}
/** Genera (o rigenera) il token: il precedente smette di funzionare. Il token in chiaro è nel risultato, mai più recuperabile. */
export async function generaToken(db, email, ora = new Date()) {
  await schema(db);
  const t = nuovoToken();
  await db.prepare("INSERT INTO tv_token (email, hash, creato) VALUES (?,?,?) ON CONFLICT(email) DO UPDATE SET hash=excluded.hash, creato=excluded.creato")
    .bind(norm(email), await impronta(t), ora.toISOString()).run();
  return t;
}
export async function revocaToken(db, email) {
  await schema(db);
  await db.prepare("DELETE FROM tv_token WHERE email=?").bind(norm(email)).run();
  return { ok: true };
}

// ── Conversione del simbolo di TradingView in simbolo Yahoo ────────────────────────────────────────────
const USA = new Set(["NASDAQ", "NYSE", "AMEX", "NYSEARCA", "NYSEAMERICAN", "ARCA", "BATS", "CBOE"]);
const SUFFISSO = { MIL: ".MI", XETR: ".DE", LSE: ".L" };
const EURONEXT = [".PA", ".AS", ".BR", ".LS"];
/** {ok, ticker} | {ok:false, motivo}. `y` = simbolo Yahoo scritto dall'utente nel messaggio (vince su tutto). `db` serve solo per EURONEXT. */
export async function convertiTicker(raw, y, db) {
  const s = String(raw || "").trim().toUpperCase();
  const esplicito = String(y || "").trim().toUpperCase();
  if (esplicito) return TICKER.test(esplicito) ? { ok: true, ticker: esplicito } : { ok: false, motivo: "simbolo non valido" };
  if (!s) return { ok: false, motivo: "simbolo mancante" };
  const i = s.indexOf(":");
  if (i < 0) return TICKER.test(s) ? { ok: true, ticker: s, senza_borsa: true } : { ok: false, motivo: "simbolo non valido" };
  const borsa = s.slice(0, i), sim = s.slice(i + 1);
  if (!sim) return { ok: false, motivo: "simbolo mancante" };
  if (USA.has(borsa)) { const t = sim.replace(/\./g, "-"); return TICKER.test(t) ? { ok: true, ticker: t } : { ok: false, motivo: "simbolo non valido" }; }
  if (SUFFISSO[borsa]) {
    const base = sim.replace(/\.$/, "");                       // TradingView scrive «BP.» per Londra
    const t = base + SUFFISSO[borsa];
    return TICKER.test(t) ? { ok: true, ticker: t } : { ok: false, motivo: "simbolo non valido" };
  }
  if (borsa === "EURONEXT" && db) {                             // Parigi, Amsterdam, Bruxelles, Lisbona: si prova con i titoli già nel portale
    const cand = EURONEXT.map((x) => sim + x);
    try {
      const r = (await db.prepare(`SELECT DISTINCT ticker FROM punteggi WHERE ticker IN (${cand.map(() => "?").join(",")})`).bind(...cand).all()).results || [];
      if (r.length === 1) return { ok: true, ticker: r[0].ticker };
    } catch (e) { /* tabella punteggi assente: resta da verificare */ }
  }
  return { ok: false, motivo: `borsa «${borsa}» non riconosciuta` };
}

/** Corpo del webhook: JSON {k, t, liv, y}. `k` può stare anche nell'URL (?k=). Ritorna {ok, dati} | {ok:false, stato, errore}. */
export function leggiCorpo(testo, kUrl) {
  if (String(testo || "").length > MAX_CORPO) return { ok: false, stato: 413, errore: "messaggio troppo lungo" };
  let b; try { b = JSON.parse(testo); } catch (e) { return { ok: false, stato: 400, errore: "il messaggio dell'alert deve essere un JSON" }; }
  if (!b || typeof b !== "object" || Array.isArray(b)) return { ok: false, stato: 400, errore: "messaggio non valido" };
  const k = String(b.k || kUrl || "").trim();
  if (!/^[0-9a-f]{48}$/.test(k)) return { ok: false, stato: 403, errore: "token non valido" };
  const n = b.liv === undefined || b.liv === null || b.liv === "" ? null : Number(b.liv);
  if (n !== null && !(Number.isFinite(n) && n > 0 && n < 1e9)) return { ok: false, stato: 400, errore: "livello non valido" };
  return { ok: true, dati: { k, t: String(b.t || "").slice(0, 40), y: b.y ? String(b.y).slice(0, 20) : "", liv: n } };
}

/** Registra un allert in D1. Nessuna scrittura sul repo privato. */
export async function registra(db, env, d, ora = new Date()) {
  await schema(db);
  const r = await db.prepare("SELECT email FROM tv_token WHERE hash=?").bind(await impronta(d.k)).first();
  if (!r) return { ok: false, stato: 403, errore: "token non valido" };
  const email = r.email;
  if (!(await abilitato(db, env, email))) return { ok: false, stato: 403, errore: "funzione non abilitata" };
  const giorno = ora.toISOString().slice(0, 10);
  const u = await db.prepare("SELECT n FROM tv_uso WHERE email=? AND giorno=?").bind(email, giorno).first();
  if (u && u.n >= MAX_AL_GIORNO) return { ok: false, stato: 429, errore: "troppi allert oggi" };
  const c = await convertiTicker(d.t, d.y, db);
  const ticker = c.ok ? c.ticker : String(d.t || "").toUpperCase().slice(0, 40);
  if (!ticker) return { ok: false, stato: 400, errore: "simbolo mancante" };
  const iso = ora.toISOString();
  await db.batch([
    db.prepare("INSERT INTO tv_uso (email, giorno, n) VALUES (?,?,1) ON CONFLICT(email, giorno) DO UPDATE SET n = n + 1").bind(email, giorno),
    db.prepare("DELETE FROM tv_uso WHERE giorno < ?").bind(new Date(ora.getTime() - 7 * 864e5).toISOString().slice(0, 10)),
    // L'allert più recente vale: livello e data si aggiornano, `applicato` resta com'è (la voce in watchlist c'è già).
    db.prepare("INSERT INTO tv_livelli (email, ticker, livello, stato, raw, aggiornato) VALUES (?,?,?,?,?,?) ON CONFLICT(email, ticker) DO UPDATE SET livello=COALESCE(excluded.livello, tv_livelli.livello), aggiornato=excluded.aggiornato, n=tv_livelli.n+1")
      .bind(email, ticker, d.liv, c.ok ? "ok" : "da_verificare", String(d.t || "").slice(0, 40), iso),
  ]);
  return { ok: true, ticker, stato: c.ok ? "ok" : "da_verificare", ...(c.ok ? {} : { motivo: c.motivo }) };
}

/** Livelli dell'utente (per la colonna «vs livello TV» della Watchlist e per il Profilo). */
export async function livelli(db, email) {
  await schema(db);
  const r = await db.prepare("SELECT ticker, livello, stato, aggiornato, n, chiusura, data_chiusura FROM tv_livelli WHERE email=? ORDER BY aggiornato DESC LIMIT 1000").bind(norm(email)).all();
  return { livelli: r.results || [] };
}

/** Voci in attesa di entrare nella watchlist (solo simboli riconosciuti). */
export async function inCoda(db, email) {
  await schema(db);
  const r = await db.prepare("SELECT ticker, livello FROM tv_livelli WHERE email=? AND applicato=0 AND stato='ok' ORDER BY aggiornato LIMIT ?").bind(norm(email), MAX_VOCI_PER_COMMIT).all();
  return r.results || [];
}
export async function segnaApplicate(db, email, tickers) {
  if (!tickers.length) return;
  await db.batch(tickers.map((t) => db.prepare("UPDATE tv_livelli SET applicato=1 WHERE email=? AND ticker=?").bind(norm(email), t)));
}

/** Aggiunge alla watchlist le voci in coda con UN solo commit. Best-effort: un errore non impedisce di leggere la watchlist. */
export async function applicaInCoda(db, env, email, uid, aggiungiVoci, fetchFn = fetch) {
  try {
    if (!(await abilitato(db, env, email))) return { applicate: 0 };
    const coda = await inCoda(db, email);
    if (!coda.length) return { applicate: 0 };
    const r = await aggiungiVoci(env, coda.map((v) => ({ ticker: v.ticker, notes: `TradingView${v.livello ? " · livello " + v.livello : ""}` })), email, fetchFn, uid);
    if (!r.ok) return { applicate: 0, errore: r.errore };
    await segnaApplicate(db, email, coda.map((v) => v.ticker));
    return { applicate: coda.length };
  } catch (e) { return { applicate: 0, errore: e.message }; }
}
