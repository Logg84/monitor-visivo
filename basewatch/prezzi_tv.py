"""basewatch/prezzi_tv.py — ultima chiusura dei titoli arrivati da TradingView, scritta in D1 (privato, non nel repo pubblico).

Gira in bases.yml dopo il giro delle 22:30 UTC (mercati chiusi). Serve alla colonna «vs livello TV» della Watchlist per i titoli
che il nostro screening non tratta: per gli altri il sito usa la chiusura dello screening. Solo informativo.
Mai bloccante: senza secret, senza tabella (funzione mai usata) o con Yahoo giù esce con 0.
"""
from __future__ import annotations

import datetime as dt
import os

import pandas as pd

BLOCCO = 80


def chiusure(frames: dict[str, pd.Series]) -> dict[str, tuple[float, str]]:
    """{ticker: (ultima chiusura, data AAAA-MM-GG)} dalle serie di chiusure giornaliere. Titoli senza dati validi: esclusi."""
    out = {}
    for t, s in frames.items():
        s = pd.to_numeric(s, errors="coerce").dropna()
        if s.empty or not (float(s.iloc[-1]) > 0):
            continue
        out[t] = (round(float(s.iloc[-1]), 4), pd.Timestamp(s.index[-1]).strftime("%Y-%m-%d"))
    return out


def scarica(tickers: list[str]) -> dict[str, pd.Series]:
    import time
    import yfinance as yf
    out = {}
    for i in range(0, len(tickers), BLOCCO):
        lotto = tickers[i:i + BLOCCO]
        try:
            raw = yf.download(lotto, period="5d", interval="1d", auto_adjust=False, group_by="ticker", threads=True, progress=False)
        except Exception as e:
            print(f"⚠️ blocco {i} non scaricato: {type(e).__name__}")
            continue
        for t in lotto:
            try:
                out[t] = (raw[t] if len(lotto) > 1 else raw)["Close"].dropna()
            except Exception:
                continue
        time.sleep(1)
    return out


def main(q=None, scarica_fn=scarica, env: dict | None = None) -> int:
    try:
        env = os.environ if env is None else env
        if q is None:
            if not all(env.get(k) for k in ("CF_ACCOUNT_ID", "CF_API_TOKEN", "CF_D1_DATABASE_ID")):
                print("prezzi TradingView: secret D1 assenti, salto")
                return 0
            from basewatch.allert_archivio import _post_rest
            q = _post_rest(env)
        try:
            righe = q("SELECT DISTINCT ticker FROM tv_livelli WHERE stato='ok'")["result"][0]["results"]
        except Exception:
            print("prezzi TradingView: nessuna tabella o nessun titolo, salto")
            return 0
        tickers = sorted({r["ticker"] for r in righe if r.get("ticker")})
        if not tickers:
            print("prezzi TradingView: nessun titolo")
            return 0
        ch = chiusure(scarica_fn(tickers))
        for t, (c, d) in ch.items():
            q("UPDATE tv_livelli SET chiusura=?, data_chiusura=? WHERE ticker=?", [c, d, t])
        print(f"prezzi TradingView: {len(ch)}/{len(tickers)} titoli aggiornati")
        return 0
    except Exception as e:
        print(f"⚠️ prezzi TradingView non aggiornati: {type(e).__name__}: {e}")
        return 0
