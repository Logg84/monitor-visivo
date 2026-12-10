// Archivio degli allert Telegram (90 giorni) con commenti per allert (28/11/2026).
// Gli allert li scrivono i due repo (workflow GitHub) nel database D1 con l'API REST; il Worker li legge e gestisce i commenti.
// Le tabelle sono create al primo uso (CREATE IF NOT EXISTS, identiche a quelle dei repo). Nessuna email esce mai verso il browser.

export const GIORNI_MEMORIA = 90, MAX_COMMENTO = 500, MAX_COMMENTI_GIORNO = 30, MAX_PER_ALLERT = 200, PAGINA = 30;
export const TIPI = ["segnale", "range", "retest", "regime", "settore", "evento", "insider", "altro"];

let pronto = false;
export async function schema(db) {
  if (pronto) return;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS allert (id INTEGER PRIMARY KEY AUTOINCREMENT, chiave TEXT UNIQUE, creato TEXT NOT NULL, tipo TEXT NOT NULL DEFAULT 'altro', ticker TEXT, testo TEXT NOT NULL, link TEXT)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_allert_creato ON allert (creato)"),
    db.prepare("CREATE TABLE IF NOT EXISTS allert_commenti (id INTEGER PRIMARY KEY AUTOINCREMENT, allert_id INTEGER NOT NULL, email TEXT NOT NULL, nome TEXT NOT NULL, testo TEXT NOT NULL, creato TEXT NOT NULL)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_allert_commenti ON allert_commenti (allert_id)"),
    db.prepare("CREATE TABLE IF NOT EXISTS allert_com_letti (email TEXT NOT NULL, allert_id INTEGER NOT NULL, visto INTEGER NOT NULL, PRIMARY KEY (email, allert_id))"),
    db.prepare("CREATE TABLE IF NOT EXISTS allert_esiti (allert_id INTEGER NOT NULL, giorni INTEGER NOT NULL, rend REAL NOT NULL, base REAL, chiuso REAL, data TEXT, PRIMARY KEY (allert_id, giorni))"),
  ]);
  pronto = true;
}
export const _azzeraSchema = () => { pronto = false; };

const pulisci = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/g, " ").trim().slice(0, n);
const limite = (ora) => new Date(ora.getTime() - GIORNI_MEMORIA * 864e5).toISOString();

/** Pagina di allert (dal più recente), con i commenti. `prima` = id dell'ultimo allert già mostrato. */
export async function elenco(db, { prima, tipo, q, com: filtroCom, limite: n } = {}, io = {}, ora = new Date()) {
  await schema(db);
  const mia = String(io.email || "").toLowerCase();
  const dove = ["creato >= ?"], p = [limite(ora)];
  // com = "con": solo allert con almeno un commento; "nuovi": solo con commenti altrui non ancora letti da chi guarda.
  if (filtroCom === "con") dove.push("EXISTS (SELECT 1 FROM allert_commenti c WHERE c.allert_id = allert.id)");
  if (filtroCom === "nuovi") { dove.push("EXISTS (SELECT 1 FROM allert_commenti c WHERE c.allert_id = allert.id AND LOWER(c.email) <> ? AND c.id > COALESCE((SELECT visto FROM allert_com_letti l WHERE l.email = ? AND l.allert_id = allert.id), 0))"); p.push(mia, mia); }
  if (Number.isInteger(prima) && prima > 0) { dove.push("id < ?"); p.push(prima); }
  if (tipo && TIPI.includes(tipo)) { dove.push("tipo = ?"); p.push(tipo); }
  const cerca = pulisci(q, 40).toUpperCase();
  if (cerca) { const e = cerca.replace(/[\\%_]/g, "\\$&"); dove.push("(UPPER(COALESCE(ticker,'')) LIKE ? ESCAPE '\\' OR UPPER(testo) LIKE ? ESCAPE '\\')"); p.push(e + "%", "%" + e + "%"); }
  const quanti = Math.min(Math.max(parseInt(n, 10) || PAGINA, 1), 50);
  const righe = (await db.prepare(`SELECT id, creato, tipo, ticker, testo, link FROM allert WHERE ${dove.join(" AND ")} ORDER BY id DESC LIMIT ?`).bind(...p, quanti + 1).all()).results || [];
  const altri = righe.length > quanti;
  const pag = righe.slice(0, quanti);
  let com = [];
  if (pag.length) {
    com = (await db.prepare(`SELECT id, allert_id, email, nome, testo, creato FROM allert_commenti WHERE allert_id IN (${pag.map(() => "?").join(",")}) ORDER BY id`).bind(...pag.map((r) => r.id)).all()).results || [];
  }
  let esiti = [];
  if (pag.length) {
    esiti = (await db.prepare(`SELECT allert_id, giorni, rend, data FROM allert_esiti WHERE allert_id IN (${pag.map(() => "?").join(",")}) ORDER BY giorni`).bind(...pag.map((r) => r.id)).all()).results || [];
  }
  const esPer = new Map();
  for (const e of esiti) (esPer.get(e.allert_id) || esPer.set(e.allert_id, []).get(e.allert_id)).push({ giorni: e.giorni, rend: e.rend, data: e.data });
  const visti = new Map();
  if (pag.length) for (const l of (await db.prepare(`SELECT allert_id, visto FROM allert_com_letti WHERE email = ? AND allert_id IN (${pag.map(() => "?").join(",")})`).bind(mia, ...pag.map((r) => r.id)).all()).results || []) visti.set(l.allert_id, l.visto);
  const per = new Map();
  for (const c of com) {
    const m = c.email.toLowerCase() === mia;
    (per.get(c.allert_id) || per.set(c.allert_id, []).get(c.allert_id)).push({ id: c.id, nome: c.nome, testo: c.testo, creato: c.creato, mio: m, nuovo: !m && c.id > (visti.get(c.allert_id) || 0), eliminabile: m || Boolean(io.admin) });
  }
  return { allert: pag.map((r) => { const cm = per.get(r.id) || []; return { ...r, commenti: cm, nuovi_com: cm.filter((x) => x.nuovo).length, esiti: esPer.get(r.id) || [] }; }), altri, ultimo_id: pag.length ? pag[pag.length - 1].id : null, giorni: GIORNI_MEMORIA };
}

/** Quanti allert sono arrivati dopo l'ultimo visto (`dopo` = id) e qual è l'ultimo id: serve al contatore nel menu. */
export async function nuovi(db, dopo, ora = new Date(), io = {}) {
  await schema(db);
  const r = await db.prepare("SELECT COALESCE(MAX(id),0) AS max, COALESCE(SUM(CASE WHEN id > ? THEN 1 ELSE 0 END),0) AS nuovi FROM allert WHERE creato >= ?").bind(Number.isInteger(dopo) && dopo > 0 ? dopo : 2147483647, limite(ora)).first();
  return { max: r ? r.max : 0, nuovi: r ? r.nuovi : 0, com_nuovi: await contaNonLetti(db, io, ora) };
}

/** Commenti altrui non ancora letti da questo utente (solo allert nei 90 giorni). */
async function contaNonLetti(db, io, ora) {
  const mia = String(io.email || "").toLowerCase();
  if (!mia) return 0;
  const r = await db.prepare("SELECT COUNT(*) n FROM allert_commenti c JOIN allert a ON a.id = c.allert_id WHERE a.creato >= ? AND LOWER(c.email) <> ? AND c.id > COALESCE((SELECT visto FROM allert_com_letti l WHERE l.email = ? AND l.allert_id = c.allert_id), 0)").bind(limite(ora), mia, mia).first();
  return r ? r.n : 0;
}

/** Segna come letti i commenti di un allert (`allert_id`) o di tutti (`tutti: true`) per chi chiama. */
export async function segnaLetti(db, io, corpo, ora = new Date()) {
  await schema(db);
  const mia = String(io.email || "").toLowerCase();
  if (corpo && corpo.tutti === true) {
    await db.prepare("INSERT INTO allert_com_letti (email, allert_id, visto) SELECT ?, c.allert_id, MAX(c.id) FROM allert_commenti c JOIN allert a ON a.id = c.allert_id WHERE a.creato >= ? GROUP BY c.allert_id ON CONFLICT (email, allert_id) DO UPDATE SET visto = excluded.visto").bind(mia, limite(ora)).run();
    return { ok: true };
  }
  const id = Number(corpo && corpo.allert_id);
  if (!Number.isInteger(id) || id < 1) return { ok: false, stato: 400, errore: "allert non valido" };
  await db.prepare("INSERT INTO allert_com_letti (email, allert_id, visto) SELECT ?, ?, MAX(id) FROM allert_commenti WHERE allert_id = ? HAVING MAX(id) IS NOT NULL ON CONFLICT (email, allert_id) DO UPDATE SET visto = excluded.visto").bind(mia, id, id).run();
  return { ok: true };
}

/** Storico dei commenti: tutti i commenti dei 90 giorni, dal più recente, con l'allert a cui si riferiscono. */
export async function storico(db, { prima, q, nuovi: soloNuovi, limite: n } = {}, io = {}, ora = new Date()) {
  await schema(db);
  const mia = String(io.email || "").toLowerCase();
  const dove = ["a.creato >= ?"], p = [limite(ora)];
  if (Number.isInteger(prima) && prima > 0) { dove.push("c.id < ?"); p.push(prima); }
  const cerca = pulisci(q, 40).toUpperCase();
  if (cerca) { const e = cerca.replace(/[\\%_]/g, "\\$&"); dove.push("(UPPER(COALESCE(a.ticker,'')) LIKE ? ESCAPE '\\' OR UPPER(c.testo) LIKE ? ESCAPE '\\' OR UPPER(c.nome) LIKE ? ESCAPE '\\')"); p.push(e + "%", "%" + e + "%", "%" + e + "%"); }
  if (soloNuovi) { dove.push("LOWER(c.email) <> ? AND c.id > COALESCE((SELECT visto FROM allert_com_letti l WHERE l.email = ? AND l.allert_id = c.allert_id), 0)"); p.push(mia, mia); }
  const quanti = Math.min(Math.max(parseInt(n, 10) || PAGINA, 1), 50);
  const righe = (await db.prepare(`SELECT c.id, c.allert_id, c.email, c.nome, c.testo, c.creato, a.ticker, a.tipo, a.testo AS allert_testo, a.creato AS allert_creato, COALESCE((SELECT visto FROM allert_com_letti l WHERE l.email = ? AND l.allert_id = c.allert_id), 0) AS visto FROM allert_commenti c JOIN allert a ON a.id = c.allert_id WHERE ${dove.join(" AND ")} ORDER BY c.id DESC LIMIT ?`).bind(mia, ...p, quanti + 1).all()).results || [];
  const pag = righe.slice(0, quanti);
  return {
    commenti: pag.map((c) => { const m = c.email.toLowerCase() === mia; return { id: c.id, allert_id: c.allert_id, nome: c.nome, testo: c.testo, creato: c.creato, mio: m, nuovo: !m && c.id > c.visto, ticker: c.ticker, tipo: c.tipo, allert_testo: String(c.allert_testo || "").slice(0, 140), allert_creato: c.allert_creato }; }),
    altri: righe.length > quanti, ultimo_id: pag.length ? pag[pag.length - 1].id : null,
  };
}

async function nomeDi(db, io) {
  const r = await db.prepare("SELECT nome FROM utenti WHERE email=?").bind(String(io.email).toLowerCase()).first().catch(() => null);
  return pulisci((r && r.nome) || String(io.email).split("@")[0], 60) || "utente";
}

export async function commenta(db, io, corpo, ora = new Date()) {
  await schema(db);
  const id = Number(corpo && corpo.allert_id), testo = pulisci(corpo && corpo.testo, MAX_COMMENTO);
  if (!Number.isInteger(id) || id < 1) return { ok: false, stato: 400, errore: "allert non valido" };
  if (!testo) return { ok: false, stato: 400, errore: "Scrivi un commento." };
  if (!(await db.prepare("SELECT 1 FROM allert WHERE id=? AND creato >= ?").bind(id, limite(ora)).first())) return { ok: false, stato: 404, errore: "Allert non trovato (forse è più vecchio di 90 giorni)." };
  const email = String(io.email).toLowerCase();
  const oggi = ora.toISOString().slice(0, 10);
  const g = await db.prepare("SELECT COUNT(*) n FROM allert_commenti WHERE email=? AND creato >= ?").bind(email, oggi).first();
  if (!io.admin && g && g.n >= MAX_COMMENTI_GIORNO) return { ok: false, stato: 429, errore: `Limite di ${MAX_COMMENTI_GIORNO} commenti al giorno raggiunto: riprova domani.` };
  const t = await db.prepare("SELECT COUNT(*) n FROM allert_commenti WHERE allert_id=?").bind(id).first();
  if (t && t.n >= MAX_PER_ALLERT) return { ok: false, stato: 429, errore: "Questo allert ha già troppi commenti." };
  await db.prepare("INSERT INTO allert_commenti (allert_id, email, nome, testo, creato) VALUES (?,?,?,?,?)").bind(id, email, await nomeDi(db, io), testo, ora.toISOString()).run();
  return { ok: true };
}

export async function elimina(db, io, corpo) {
  await schema(db);
  const id = Number(corpo && corpo.id);
  if (!Number.isInteger(id) || id < 1) return { ok: false, stato: 400, errore: "commento non valido" };
  const c = await db.prepare("SELECT email FROM allert_commenti WHERE id=?").bind(id).first();
  if (!c) return { ok: false, stato: 404, errore: "commento non trovato" };
  if (!io.admin && c.email.toLowerCase() !== String(io.email).toLowerCase()) return { ok: false, stato: 403, errore: "Puoi eliminare solo i tuoi commenti." };
  await db.prepare("DELETE FROM allert_commenti WHERE id=?").bind(id).run();
  return { ok: true };
}

/** Pulizia oltre i 90 giorni (la fanno anche i repo a ogni scrittura). */
export async function pulizia(db, ora = new Date()) {
  await schema(db);
  const l = limite(ora);
  await db.batch([
    db.prepare("DELETE FROM allert_commenti WHERE allert_id IN (SELECT id FROM allert WHERE creato < ?)").bind(l),
    db.prepare("DELETE FROM allert_com_letti WHERE allert_id IN (SELECT id FROM allert WHERE creato < ?)").bind(l),
    db.prepare("DELETE FROM allert_esiti WHERE allert_id IN (SELECT id FROM allert WHERE creato < ?)").bind(l),
    db.prepare("DELETE FROM allert WHERE creato < ?").bind(l),
  ]);
}
