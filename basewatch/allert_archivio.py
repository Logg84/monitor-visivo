"""
Archivio degli allert Telegram per il portale (28/11/2026): ogni allert inviato viene copiato nella tabella `allert` del
database D1 «basewatch» (API REST di Cloudflare); la pagina «Allert» del sito li mostra per 90 giorni con i commenti.
Variabili d'ambiente (le stesse già usate per i punteggi): CF_ACCOUNT_ID, CF_API_TOKEN, CF_D1_DATABASE_ID.
Best-effort: senza variabili o con un errore NON solleva eccezioni e NON blocca l'invio dell'allert (ritorna False).
Questo file è identico a core/allert_archivio.py del repo privato: se lo modifichi, modifica anche l'altro.
Solo informazione: nessun segreto viene stampato.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
import urllib.request

GIORNI_MEMORIA = 90
MAX_TESTO = 3000
TIPI = ("segnale", "range", "retest", "regime", "settore", "evento", "insider", "altro")
DDL = [
    "CREATE TABLE IF NOT EXISTS allert (id INTEGER PRIMARY KEY AUTOINCREMENT, chiave TEXT UNIQUE, creato TEXT NOT NULL, tipo TEXT NOT NULL DEFAULT 'altro', ticker TEXT, testo TEXT NOT NULL, link TEXT)",
    "CREATE INDEX IF NOT EXISTS idx_allert_creato ON allert (creato)",
    "CREATE TABLE IF NOT EXISTS allert_commenti (id INTEGER PRIMARY KEY AUTOINCREMENT, allert_id INTEGER NOT NULL, email TEXT NOT NULL, nome TEXT NOT NULL, testo TEXT NOT NULL, creato TEXT NOT NULL)",
    "CREATE INDEX IF NOT EXISTS idx_allert_commenti ON allert_commenti (allert_id)",
    "CREATE TABLE IF NOT EXISTS allert_esiti (allert_id INTEGER NOT NULL, giorni INTEGER NOT NULL, rend REAL NOT NULL, base REAL, chiuso REAL, data TEXT, PRIMARY KEY (allert_id, giorni))",
]
_URL_TV = re.compile(r"https://www\.tradingview\.com/[^\s)\]>]+")
_pronto: set[str] = set()      # database già preparati (schema + pulizia) in questo processo


def _markdown_a_testo(m: str) -> str:
    """«[testo](url)» → «testo: url»; grassetto «*x*» senza asterischi (come il ripiego di Telegram)."""
    t = re.sub(r"\[([^\]\n]+)\]\((https?://[^)\s]+)\)", r"\1: \2", str(m))
    return re.sub(r"\*([^*\n]+)\*", r"\1", t)


def _post_rest(env: dict):
    """q(sql, params) → risposta JSON dell'API REST di D1; solleva RuntimeError senza segreti."""
    url = (f"https://api.cloudflare.com/client/v4/accounts/{env['CF_ACCOUNT_ID']}"
           f"/d1/database/{env['CF_D1_DATABASE_ID']}/query")

    def q(sql: str, params: list | None = None) -> dict:
        req = urllib.request.Request(url, data=json.dumps({"sql": sql, "params": params or []}).encode(), method="POST",
                                     headers={"Authorization": f"Bearer {env['CF_API_TOKEN']}", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                j = json.loads(r.read())
        except Exception as e:
            raise RuntimeError(f"Cloudflare D1: {type(e).__name__}") from None
        if not j.get("success"):
            raise RuntimeError("Cloudflare D1: richiesta non riuscita")
        return j
    return q


def chiave_allert(tipo: str, ticker: str | None, testo: str, giorno: str) -> str:
    """Identità dell'allert: tipo + ticker + giorno UTC + impronta del testo (lo stesso allert nello stesso giorno = una sola riga)."""
    return f"{tipo}:{(ticker or '').upper()}:{giorno}:{hashlib.sha1(str(testo).encode('utf-8')).hexdigest()[:10]}"


def archivia(testo: str, tipo: str = "altro", ticker: str | None = None, link: str | None = None, chiave: str | None = None,
             ora: dt.datetime | None = None, env: dict | None = None, q=None) -> bool:
    """Copia l'allert nell'archivio. True se salvato (o già presente). Mai eccezioni. `q` = esecutore SQL iniettato (test)."""
    try:
        env = os.environ if env is None else env
        if q is None:
            if not all(env.get(k) for k in ("CF_ACCOUNT_ID", "CF_API_TOKEN", "CF_D1_DATABASE_ID")):
                return False
            q = _post_rest(env)
        ora = ora or dt.datetime.now(dt.timezone.utc)
        testo = _markdown_a_testo(testo).strip()[:MAX_TESTO]
        if not testo:
            return False
        tipo = tipo if tipo in TIPI else "altro"
        if link is None:
            m = _URL_TV.search(testo)
            link = m.group(0) if m else None
        iso = ora.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        k = chiave or chiave_allert(tipo, ticker, testo, iso[:10])
        id_db = str(env.get("CF_D1_DATABASE_ID") or "test")
        if id_db not in _pronto:
            for s in DDL:
                q(s)
            _pronto.add(id_db)
        q("INSERT OR IGNORE INTO allert (chiave, creato, tipo, ticker, testo, link) VALUES (?,?,?,?,?,?)",
          [k, iso, tipo, (ticker or None), testo, link])
        limite = (ora - dt.timedelta(days=GIORNI_MEMORIA)).astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        q("DELETE FROM allert_commenti WHERE allert_id IN (SELECT id FROM allert WHERE creato < ?)", [limite])
        q("DELETE FROM allert_esiti WHERE allert_id IN (SELECT id FROM allert WHERE creato < ?)", [limite])
        q("DELETE FROM allert WHERE creato < ?", [limite])
        return True
    except Exception as e:
        print(f"⚠️ archivio allert non aggiornato: {type(e).__name__}: {e}")
        return False


# Tipo di archivio per i tipi di alert dello screening (alerts.py). I livelli personali («LIVELLO_*») NON vanno mai nell'archivio.
def tipo_da_alert(t: str) -> str | None:
    t = str(t or "")
    if t.startswith("LIVELLO"):
        return None
    if t.startswith(("REVERSAL", "SIFREDIANA")):
        return "segnale"
    if t == "REGIME_CHANGE":
        return "regime"
    if t.startswith("INSIDER"):
        return "insider"
    if t.startswith("TRIMESTRALE"):
        return "evento"
    return "altro"


def archivia_alert(a: dict, **kw) -> bool:
    """Archivia un alert di alerts.py (dict con type/text/ticker/regime); salta i livelli personali. Best-effort."""
    tipo = tipo_da_alert(a.get("type"))
    if tipo is None:
        return False
    ora = kw.get("ora") or dt.datetime.now(dt.timezone.utc)
    chiave = f"{a.get('ticker', '')}:{a.get('type')}:{a.get('regime', '')}:{ora.astimezone(dt.timezone.utc).date()}"
    return archivia(a.get("text", ""), tipo, a.get("ticker") or None, chiave=chiave, **kw)
