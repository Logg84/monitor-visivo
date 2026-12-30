"""Giro giornaliero delle proposte core: prezzi e conti da Yahoo → punteggio → tabella `proposte` in D1 → Telegram privato.

REPO PUBBLICO: nei log solo conteggi e tipi di errore. Mai ticker, nomi, prezzi o importi; nessun file scritto.
Telegram solo alla chat del secret PROPOSTE_CHAT_ID (mai TELEGRAM_CHAT_ID, che può avere altri lettori): se manca, niente messaggio.
"""
from __future__ import annotations

import contextlib
import datetime as dt
import functools
import io
import json
import logging
import os
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import pandas as pd  # noqa: E402

from basewatch import proposte_core as pc  # noqa: E402
from basewatch import proposte_extra as px  # noqa: E402
from basewatch import proposte_segnali as ps  # noqa: E402
from basewatch.allert_archivio import _post_rest  # noqa: E402
from basewatch.io import _colonne_titolo, fondamentali, serie_grafico  # noqa: E402

DDL = """CREATE TABLE IF NOT EXISTS proposte (data TEXT NOT NULL, livello TEXT NOT NULL, ticker TEXT NOT NULL,
 punti INTEGER NOT NULL, stato TEXT NOT NULL, extra TEXT NOT NULL, run_utc TEXT NOT NULL, PRIMARY KEY (data, livello, ticker))"""
DDL_SERIE = "CREATE TABLE IF NOT EXISTS proposte_serie (ticker TEXT PRIMARY KEY, serie TEXT NOT NULL, data TEXT NOT NULL)"
DDL_UNIVERSO = "CREATE TABLE IF NOT EXISTS proposte_universo (ticker TEXT PRIMARY KEY, aggiunto TEXT NOT NULL)"
DDL_CANDIDATI = "CREATE TABLE IF NOT EXISTS proposte_candidati (ticker TEXT PRIMARY KEY, nome TEXT NOT NULL, capitalizzazione REAL, data TEXT NOT NULL)"
MIN_TITOLI = 0.6   # sotto questa quota di titoli letti il giro fallisce e non scrive (Yahoo giù)


def scarica(tickers: list[str], anni: int | str = 10) -> dict[str, pd.DataFrame]:
    """OHLC + volume, solo barre chiuse (la barra di oggi è scartata)."""
    import yfinance as yf
    raw = yf.download(tickers, period="max" if anni == "max" else f"{anni}y", interval="1d", auto_adjust=True, group_by="ticker", threads=True, progress=False)
    oggi = pd.Timestamp(dt.datetime.now(dt.timezone.utc).date())
    out = {}
    for t in tickers:
        try:
            df = _colonne_titolo(raw, t)[["Open", "High", "Low", "Close", "Volume"]].dropna(subset=["Close"])
            df.index = pd.to_datetime(df.index).tz_localize(None)
            out[t] = df[df.index < oggi]
        except Exception:
            continue
    return out


def prossima_trimestrale(ticker: str, oggi: dt.date) -> dt.date | None:
    try:
        import yfinance as yf
        date = (yf.Ticker(ticker).calendar or {}).get("Earnings Date") or []
        return min((d for d in date if d >= oggi), default=None)
    except Exception:
        return None


def calcola(prezzi: dict, fond=fondamentali, trimestrale=prossima_trimestrale, oggi: dt.date | None = None, universo: list | None = None) -> dict[str, dict]:
    oggi = oggi or dt.date.today()
    schede = {}
    for ticker, nome, indice, banca in universo or pc.UNIVERSO:
        df = prezzi.get(ticker)
        if df is None:
            continue
        try:
            s = pc.analizza(df, prezzi.get(indice), fond(ticker), banca, trimestrale(ticker, oggi), oggi)
        except Exception as e:
            print(f"⚠️ un titolo non calcolato ({type(e).__name__})")
            continue
        if s:
            schede[ticker] = {**s, "nome": nome}
    return pc.scegli(schede)


def leggi_avvisi(q, adesso: dt.datetime) -> list[dict]:
    limite = (adesso - dt.timedelta(days=max(ps.GIORNI_BREVE, ps.GIORNI_MEDIO) + 1)).strftime("%Y-%m-%dT00:00:00.000Z")
    j = q("SELECT creato, ticker, testo FROM allert WHERE tipo='segnale' AND ticker IS NOT NULL AND creato >= ?", [limite])
    return j["result"][0]["results"] or []


def universo_completo(q, fond) -> list:
    """Elenco fisso più i titoli aggiunti dal portale (tabella `proposte_universo`)."""
    q(DDL_UNIVERSO)
    noti = {u[0] for u in pc.UNIVERSO}
    out = list(pc.UNIVERSO)
    for r in q("SELECT ticker FROM proposte_universo ORDER BY ticker")["result"][0]["results"] or []:
        t = str(r["ticker"]).upper()
        if px.SIMBOLO.match(t) and t not in noti:
            f = fond(t)
            out.append(px.voce_universo(t, f.get("longName"), f.get("sector")))
    return out


def aggiungi_notizie(livelli: dict[str, dict], notizie_fn) -> None:
    lette: dict[str, list] = {}
    for schede in livelli.values():
        for t, s in schede.items():
            if t not in lette:
                lette[t] = notizie_fn(t)
            s["notizie"] = lette[t]
            if px.da_leggere(lette[t]):
                s["avvisi"].append("notizie da leggere prima di comprare")


def aggiorna_candidati(q, universo: list, giorno: str, quotazioni_fn) -> int | None:
    """Una volta ogni 30 giorni: grandi aziende non ancora seguite, da aggiungere con un clic. None = non era ora."""
    q(DDL_CANDIDATI)
    ultimo = q("SELECT MAX(data) AS d FROM proposte_candidati")["result"][0]["results"][0]["d"]
    if ultimo and (dt.date.fromisoformat(giorno) - dt.date.fromisoformat(ultimo)).days < px.GIORNI_CANDIDATI:
        return None
    nuovi = px.filtra_candidati(quotazioni_fn(), universo)
    if not nuovi:
        return 0
    q("DELETE FROM proposte_candidati")
    for c in nuovi:
        q("INSERT INTO proposte_candidati (ticker, nome, capitalizzazione, data) VALUES (?,?,?,?)",
          [c["ticker"], c["nome"], c["capitalizzazione"], giorno])
    return len(nuovi)


def calcola_segnali(avvisi: list[dict], prezzi_fn, fond, trimestrale, adesso: dt.datetime) -> tuple[dict, dict, dict]:
    """(schede breve, schede medio, prezzi scaricati) per i soli titoli usciti dagli avvisi."""
    br, me = ps.per_livello(avvisi, adesso)
    tickers = sorted(set(br) | set(me))
    prezzi = prezzi_fn(tickers) if tickers else {}
    b, m, info = {}, {}, {}
    oggi = adesso.date()
    for t in tickers:
        df = prezzi.get(t)
        if df is None or df.empty:
            continue
        try:
            info[t] = fond(t)
            tri = trimestrale(t, oggi)
            for scheda, dest in ((ps.breve(br[t], df, info[t]) if t in br else None, b),
                                 (ps.medio(me[t], df, info[t], oggi) if t in me else None, m)):
                if scheda:
                    if tri and 0 <= (tri - oggi).days <= pc.GIORNI_TRIMESTRALE:
                        scheda["avvisi"].append(f"trimestrale il {tri:%d/%m}")
                    dest[t] = scheda
        except Exception as e:
            print(f"⚠️ un titolo non calcolato ({type(e).__name__})")
    return ps.scegli(b), ps.scegli(m), prezzi


def scrivi(q, livelli: dict[str, dict], giorno: str, run_utc: str) -> None:
    """`livelli` = {livello: {ticker: scheda}}; i livelli assenti non vengono toccati."""
    q(DDL)
    for livello, schede in livelli.items():
        q("DELETE FROM proposte WHERE data=? AND livello=?", [giorno, livello])
        for ticker, s in schede.items():
            q("INSERT INTO proposte (data, livello, ticker, punti, stato, extra, run_utc) VALUES (?,?,?,?,?,?,?)",
              [giorno, livello, ticker, s["punti"], s["stato"], json.dumps(s, ensure_ascii=False), run_utc])


def scrivi_serie(q, prezzi: dict, tickers, giorno: str) -> None:
    """Candele giornaliere e settimanali per il grafico della scheda (il sito le ha solo per i titoli con un range)."""
    q(DDL_SERIE)
    for t in sorted(set(tickers)):
        df = prezzi.get(t)
        if df is None or df.empty:
            continue
        df = df.dropna(subset=["Open", "High", "Low", "Close"])
        w = df.resample("W-FRI").agg({"Open": "first", "High": "max", "Low": "min", "Close": "last"}).dropna()
        serie = {"1D": serie_grafico(df, 320), "1W": serie_grafico(w, 200)}
        q("INSERT OR REPLACE INTO proposte_serie (ticker, serie, data) VALUES (?,?,?)",
          [t, json.dumps(serie, separators=(",", ":")), giorno])


def messaggio(schede: dict[str, dict], giorno: str) -> str:
    p = sorted(((t, s) for t, s in schede.items() if s["stato"] == "proposta"), key=lambda x: (-x[1]["punti"], -x[1]["zona"]))
    righe = [f"📋 Proposte core del {dt.date.fromisoformat(giorno):%d/%m}"]
    if not p:
        righe.append("Nessuna proposta valida oggi.")
    for t, s in p:
        righe.append(f"\n{s['nome']} ({t}) · {s['punti']}/6 · zona {s['zona']}\nPrezzo {s['prezzo']} {s['valuta'] or ''} · -{s['calo']}% dal massimo")
        if s["avvisi"]:
            righe.append("⚠️ " + "; ".join(s["avvisi"]))
    righe.append("\nRegole non ancora validate. Nessun ordine automatico.")
    return "\n".join(righe)


def invia(testo: str, env: dict) -> bool | None:
    """None = non configurato. Mai il testo o la risposta di Telegram nei log."""
    token, chat = env.get("TELEGRAM_BOT_TOKEN"), (env.get("PROPOSTE_CHAT_ID") or "").strip()
    if not token or not chat:
        return None
    req = urllib.request.Request(f"https://api.telegram.org/bot{token}/sendMessage", method="POST",
                                 data=json.dumps({"chat_id": chat, "text": testo, "disable_web_page_preview": True}).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return bool(json.loads(r.read()).get("ok"))
    except Exception as e:
        print(f"⚠️ Telegram: {type(e).__name__}")
        return False


def main(env: dict | None = None, q=None, prezzi_fn=scarica, fond=fondamentali, trimestrale=prossima_trimestrale,
         notizie=px.notizie_yahoo, quotazioni=px.quotazioni_grandi) -> int:
    env = dict(os.environ) if env is None else env
    if q is None:
        if not all(env.get(k) for k in ("CF_ACCOUNT_ID", "CF_API_TOKEN", "CF_D1_DATABASE_ID")):
            print("Secret di Cloudflare D1 mancanti: giro non eseguito.")
            return 1
        q = _post_rest(env)
    logging.getLogger("yfinance").setLevel(logging.CRITICAL + 1)
    adesso = dt.datetime.now(dt.timezone.utc)
    try:
        # yfinance stampa i ticker che falliscono: tutto ciò che scrive la libreria resta in memoria e viene buttato
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            universo = universo_completo(q, fond)
            prezzi = prezzi_fn([u[0] for u in universo] + pc.INDICI)
            schede = calcola(prezzi, fond, trimestrale, adesso.date(), universo)
            aggiungi_notizie({"core": schede}, notizie)
        if len(schede) < MIN_TITOLI * len(universo):
            print(f"Dati insufficienti: {len(schede)} titoli su {len(universo)}. Nulla è stato scritto.")
            return 1
        giorno = adesso.date().isoformat()
        run = adesso.isoformat(timespec="seconds")
        scrivi(q, {"core": schede}, giorno, run)
    except Exception as e:
        print(f"Giro non riuscito ({type(e).__name__}).")
        return 1
    esito_segnali = 0
    br, me, prezzi_s = {}, {}, {}
    try:
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            # breve e medio: tutto lo storico, serve per il massimo storico
            storico = functools.partial(scarica, anni="max") if prezzi_fn is scarica else prezzi_fn
            br, me, prezzi_s = calcola_segnali(leggi_avvisi(q, adesso), storico, fond, trimestrale, adesso)
            aggiungi_notizie({"breve": br, "medio": me}, notizie)
        scrivi(q, {"breve": br, "medio": me}, giorno, run)
        print(f"Breve: {len(br)} titoli, medio: {len(me)} titoli.")
    except Exception as e:
        esito_segnali = 1
        print(f"Breve e medio non calcolati ({type(e).__name__}).")
    try:
        scrivi_serie(q, {**prezzi, **prezzi_s}, list(schede) + list(br) + list(me), giorno)
    except Exception as e:
        print(f"Grafici non salvati ({type(e).__name__}).")
    try:
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            n = aggiorna_candidati(q, universo, giorno, quotazioni)
        if n is not None:
            print(f"Candidati nuovi: {n}.")
    except Exception as e:
        print(f"Candidati non aggiornati ({type(e).__name__}).")
    esito = invia(messaggio(schede, giorno), env)
    print(f"Titoli calcolati: {len(schede)} su {len(universo)}. Scritti in D1.")
    print("Telegram: " + ("non configurato" if esito is None else "inviato" if esito else "NON inviato"))
    return esito_segnali


if __name__ == "__main__":
    sys.exit(main())
