"""Proposte di breve e medio: SOLO titoli usciti dagli avvisi del portale (tabella D1 `allert`).

Calcolo puro, nessuna rete e nessuna stampa. Regole non validate.
  breve  Candelona (Sifrediana) o Reversal verde >= 5/6, indicativamente 5 sedute (tetto 10). Stop 1,5×ATR, obiettivo 2× il rischio.
  medio  Reversal >= 4/6 delle ultime 2 settimane: «proposta» con conti solidi. Conferma settimanale e R/R < 1,5 sono solo
         note (30/12/2026: nella simulazione sugli avvisi, come filtri peggioravano il risultato).
         Stop sotto il minimo di 20 sedute, obiettivo al massimo di 126 sedute.
"""
from __future__ import annotations

import datetime as dt
import re

import pandas as pd

from basewatch import proposte_core as pc

GIORNI_BREVE, GIORNI_MEDIO = 16, 14      # giorni di calendario in cui si cercano gli avvisi
SEDUTE_BREVE, SEDUTE_MASSIME = 5, 10   # durata indicativa e tetto
RR_MINIMO = 1.5
_PUNTI = re.compile(r"Stato Segnale:\W*?(🟢|🟡)\s*(\d)/6")


def leggi_avviso(a: dict) -> dict | None:
    """{ticker, punti (None = candelona), verde, creato} oppure None se non è un segnale."""
    t, testo = str(a.get("ticker") or "").strip().upper(), str(a.get("testo") or "")
    try:
        creato = dt.datetime.fromisoformat(str(a.get("creato")).replace("Z", "+00:00"))
    except ValueError:
        return None
    if not t:
        return None
    if "CANDELONA" in testo:
        return {"ticker": t, "punti": None, "verde": True, "creato": creato}
    m = _PUNTI.search(testo)
    return {"ticker": t, "punti": int(m.group(2)), "verde": m.group(1) == "🟢", "creato": creato} if m else None


def per_livello(avvisi: list[dict], adesso: dt.datetime) -> tuple[dict, dict]:
    """({ticker: avviso più recente} per breve, idem per medio)."""
    breve, medio = {}, {}
    for a in sorted(filter(None, map(leggi_avviso, avvisi)), key=lambda x: x["creato"]):
        eta = (adesso - a["creato"]).days
        if eta <= GIORNI_BREVE and (a["punti"] is None or (a["verde"] and a["punti"] >= 5)):
            breve[a["ticker"]] = a
        if eta <= GIORNI_MEDIO and a["punti"] is not None and a["punti"] >= 4:
            medio[a["ticker"]] = a
    return breve, medio


def atr(df: pd.DataFrame, n: int = 14) -> float:
    prima = df["Close"].shift()
    tr = pd.concat([df["High"] - df["Low"], (df["High"] - prima).abs(), (df["Low"] - prima).abs()], axis=1).max(axis=1)
    return float(tr.tail(n).mean())


def dal_massimo_storico(df: pd.DataFrame) -> float:
    """Calo % (positivo) dell'ultima chiusura dal massimo di tutta la serie ricevuta (nel giro: tutto lo storico Yahoo)."""
    return round(max(0.0, 1 - float(df["Close"].iloc[-1]) / float(df["High"].max())) * 100, 1)


def _scheda(avviso: dict, df: pd.DataFrame, f: dict, entrata: float, stop: float, obiettivo: float) -> dict:
    return {"punti": avviso["punti"] or 0, "origine": "candelona" if avviso["punti"] is None else "reversal",
            "avviso_del": avviso["creato"].date().isoformat(), "data_prezzo": str(df.index[-1])[:10],
            "prezzo": round(float(df["Close"].iloc[-1]), 2), "valuta": f.get("currency"),
            "nome": f.get("longName") or avviso["ticker"], "entrata": round(entrata, 2), "stop": round(stop, 2),
            "obiettivo": round(obiettivo, 2), "dal_ath": dal_massimo_storico(df), "avvisi": []}


def breve(avviso: dict, df: pd.DataFrame, f: dict) -> dict | None:
    """None se scaduta, già arrivata a stop/obiettivo o dati insufficienti."""
    giorno = avviso["creato"].date()
    # un avviso prima delle 20 UTC si basa sulla chiusura del giorno precedente
    fino = df.index.date <= giorno if avviso["creato"].hour >= 20 else df.index.date < giorno
    prima, dopo = df[fino], df[~fino]
    if len(prima) < 30 or len(dopo) >= SEDUTE_MASSIME:
        return None
    entrata, a = float(prima["Close"].iloc[-1]), atr(prima)
    stop, obiettivo = entrata - 1.5 * a, entrata + 3 * a
    if a <= 0 or (len(dopo) and (dopo["Low"].min() <= stop or dopo["High"].max() >= obiettivo)):
        return None
    s = _scheda(avviso, df, f, entrata, stop, obiettivo)
    s.update(stato="proposta", rr=2.0, sedute=len(dopo))
    if len(dopo) >= SEDUTE_BREVE:
        s["avvisi"].append(f"oltre le {SEDUTE_BREVE} sedute indicative")
    return s


def settimana_confermata(df: pd.DataFrame, oggi: dt.date) -> bool:
    """L'ultima settimana conclusa ha chiuso sopra la precedente."""
    w = df["Close"].resample("W-FRI").last().dropna()
    w = w[w.index.date < oggi]
    return len(w) >= 2 and bool(w.iloc[-1] > w.iloc[-2])


def medio(avviso: dict, df: pd.DataFrame, f: dict, oggi: dt.date) -> dict | None:
    if len(df) < 126:
        return None
    entrata = float(df["Close"].iloc[-1])
    stop, obiettivo = float(df["Low"].tail(20).min()) * 0.99, float(df["High"].tail(126).max())
    if entrata <= stop:
        return None
    rr = (obiettivo - entrata) / (entrata - stop)
    conti = pc.punto_conti(f, f.get("sector") == "Financial Services")
    blocchi, note = [], []
    if conti is not True:
        blocchi.append("conti non disponibili" if conti is None else "conti non solidi")
    if round(rr, 1) <= 0:
        blocchi.append("già sul massimo: nessun obiettivo")
    if not settimana_confermata(df, oggi):
        note.append("manca la conferma settimanale")
    if rr < RR_MINIMO:
        note.append(f"rischio/rendimento {rr:.1f}")
    s = _scheda(avviso, df, f, entrata, stop, obiettivo)
    s.update(stato="da confermare" if blocchi else "proposta", rr=round(rr, 1), avvisi=blocchi + note)
    return s


def scegli(schede: dict[str, dict]) -> dict[str, dict]:
    """Al massimo MAX_PROPOSTE «proposta» (punti, candelona = 5; poi R/R; poi avviso più recente); le altre restano «valida»."""
    ordine = sorted((t for t, s in schede.items() if s["stato"] == "proposta"),
                    key=lambda t: (-(schede[t]["punti"] or 5), -schede[t]["rr"], -dt.date.fromisoformat(schede[t]["avviso_del"]).toordinal(), t))
    for t in ordine[pc.MAX_PROPOSTE:]:
        schede[t]["stato"] = "valida"
    return schede
