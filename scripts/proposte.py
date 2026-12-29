"""Giro giornaliero delle proposte core: prezzi e conti da Yahoo → punteggio → tabella `proposte` in D1 → Telegram privato.

REPO PUBBLICO: nei log solo conteggi e tipi di errore. Mai ticker, nomi, prezzi o importi; nessun file scritto.
Telegram solo alla chat del secret PROPOSTE_CHAT_ID (mai TELEGRAM_CHAT_ID, che può avere altri lettori): se manca, niente messaggio.
"""
from __future__ import annotations

import contextlib
import datetime as dt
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
from basewatch.allert_archivio import _post_rest  # noqa: E402
from basewatch.io import _colonne_titolo, fondamentali  # noqa: E402

DDL = """CREATE TABLE IF NOT EXISTS proposte (data TEXT NOT NULL, livello TEXT NOT NULL, ticker TEXT NOT NULL,
 punti INTEGER NOT NULL, stato TEXT NOT NULL, extra TEXT NOT NULL, run_utc TEXT NOT NULL, PRIMARY KEY (data, livello, ticker))"""
MIN_TITOLI = 0.6   # sotto questa quota di titoli letti il giro fallisce e non scrive (Yahoo giù)


def scarica(tickers: list[str]) -> dict[str, pd.DataFrame]:
    """OHLC + volume, 10 anni, solo barre chiuse (la barra di oggi è scartata)."""
    import yfinance as yf
    raw = yf.download(tickers, period="10y", interval="1d", auto_adjust=True, group_by="ticker", threads=True, progress=False)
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


def calcola(prezzi: dict, fond=fondamentali, trimestrale=prossima_trimestrale, oggi: dt.date | None = None) -> dict[str, dict]:
    oggi = oggi or dt.date.today()
    schede = {}
    for ticker, nome, indice, banca in pc.UNIVERSO:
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


def scrivi(q, schede: dict[str, dict], giorno: str, run_utc: str) -> None:
    q(DDL)
    q("DELETE FROM proposte WHERE data=? AND livello='core'", [giorno])
    for ticker, s in schede.items():
        q("INSERT INTO proposte (data, livello, ticker, punti, stato, extra, run_utc) VALUES (?,?,?,?,?,?,?)",
          [giorno, "core", ticker, s["punti"], s["stato"], json.dumps(s, ensure_ascii=False), run_utc])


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


def main(env: dict | None = None, q=None, prezzi_fn=scarica, fond=fondamentali, trimestrale=prossima_trimestrale) -> int:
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
            prezzi = prezzi_fn([u[0] for u in pc.UNIVERSO] + pc.INDICI)
            schede = calcola(prezzi, fond, trimestrale, adesso.date())
        if len(schede) < MIN_TITOLI * len(pc.UNIVERSO):
            print(f"Dati insufficienti: {len(schede)} titoli su {len(pc.UNIVERSO)}. Nulla è stato scritto.")
            return 1
        giorno = adesso.date().isoformat()
        scrivi(q, schede, giorno, adesso.isoformat(timespec="seconds"))
    except Exception as e:
        print(f"Giro non riuscito ({type(e).__name__}).")
        return 1
    esito = invia(messaggio(schede, giorno), env)
    print(f"Titoli calcolati: {len(schede)} su {len(pc.UNIVERSO)}. Scritti in D1.")
    print("Telegram: " + ("non configurato" if esito is None else "inviato" if esito else "NON inviato"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
