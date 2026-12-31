"""Esiti dal vivo delle proposte. Calcolo puro, nessuna rete e nessuna stampa.

Regole fissate il 31/12/2026, PRIMA di vedere i risultati (lo stesso giorno: solo «proposta», scelta di Marco): non cambiarle a risultati visti.
  Caso      prima comparsa di un titolo in un livello con stato «proposta» (le prime 3 del giorno; 5 dal 1/1/2027).
  Entrata   apertura della prima seduta dalla data della proposta (il giro esce prima dell'apertura USA).
  Breve     stop e obiettivo salvati, tetto 10 sedute. Medio: tetto 40. Stesso giorno stop e obiettivo = stop.
            Il caso si conta solo a finestra completa. Apertura già fuori da stop/obiettivo = non eseguibile.
  Lungo     rendimento alla chiusura della 20ª, 60ª e 252ª seduta.
  Confronto la stessa regola (stesse distanze % di stop e obiettivo) sui titoli degli indici, stesso giorno.
  Costi     andata e ritorno: USA 0,2%, Europa 0,4% (su casi e confronto). Senza finanziamento CFD.
"""
from __future__ import annotations

import pandas as pd

SEDUTE = {"breve": 10, "medio": 40}
ORIZZONTI = (20, 60, 252)
CASI_MINIMI, GIORNI_MINIMI = 100, 90


def costo(ticker: str) -> float:
    return 0.4 if "." in ticker and ticker.rsplit(".", 1)[1] not in ("A", "B") else 0.2


def primi_casi(righe: list[dict]) -> list[dict]:
    """`righe` = {data, livello, ticker, stato, extra (dict)}; resta la prima comparsa per livello e titolo."""
    visti: dict[tuple, dict] = {}
    for r in sorted(righe, key=lambda x: x["data"]):
        if r["stato"] == "proposta":
            visti.setdefault((r["livello"], r["ticker"]), r)
    return list(visti.values())


def uscita(df: pd.DataFrame, stop: float, obiettivo: float) -> tuple[float, str]:
    """Entrata all'apertura della prima barra di `df` (già tagliato al tetto di sedute)."""
    for j, (o, h, l) in enumerate(zip(df["Open"].values, df["High"].values, df["Low"].values)):
        if j and o <= stop:
            return float(o), "stop"
        if l <= stop:
            return stop, "stop"
        if j and o >= obiettivo:
            return float(o), "obiettivo"
        if h >= obiettivo:
            return obiettivo, "obiettivo"
    return float(df["Close"].iloc[-1]), "tempo"


def _finestra(df: pd.DataFrame | None, giorno: str, sedute: int) -> pd.DataFrame | None:
    """Le `sedute` barre dalla data; None se mancano i prezzi o la finestra non è ancora completa."""
    if df is None or df.empty or df.index[0] > pd.Timestamp(giorno):
        return None
    w = df[df.index >= pd.Timestamp(giorno)].head(sedute)
    return w if len(w) == sedute else None


def _media(x: list[float]) -> float:
    return sum(x) / len(x)


def _riassunto(casi: list[tuple[float, float]]) -> dict:
    """`casi` = [(rendimento %, confronto %)]."""
    if not casi:
        return {"n": 0}
    r, c = [a for a, _ in casi], [b for _, b in casi]
    return {"n": len(casi), "medio": round(_media(r), 2), "confronto": round(_media(c), 2),
            "vantaggio": round(_media(r) - _media(c), 2), "positivi": round(100 * sum(v > 0 for v in r) / len(r))}


def operativo(casi: list[dict], prezzi: dict, universo: list[str], sedute: int) -> dict:
    chiusi, motivi, in_corso, scartati = [], {"stop": 0, "obiettivo": 0, "tempo": 0}, 0, 0
    for c in casi:
        x, giorno = c["extra"], c["data"]
        df = prezzi.get(c["ticker"])
        w = _finestra(df, giorno, sedute)
        if w is None:
            in_corso += 1
            continue
        try:
            # prezzi Yahoo rettificati dopo dividendi e frazionamenti: stop e obiettivo salvati vanno riportati alla stessa base
            fattore = float(df["Close"].loc[: x["data_prezzo"]].iloc[-1]) / float(x["prezzo"])
            e, stop, ob = float(w["Open"].iloc[0]), x["stop"] * fattore, x["obiettivo"] * fattore
        except (KeyError, IndexError, TypeError, ZeroDivisionError):
            scartati += 1
            continue
        if not stop < e < ob:
            scartati += 1
            continue
        prezzo, motivo = uscita(w, stop, ob)
        ds, do = stop / e, ob / e
        controllo = []
        for t in universo:
            u = _finestra(prezzi.get(t), giorno, sedute)
            if u is None:
                continue
            a = float(u["Open"].iloc[0])
            if a > 0:
                controllo.append(100 * (uscita(u, a * ds, a * do)[0] / a - 1) - costo(t))
        if not controllo:
            scartati += 1
            continue
        chiusi.append((100 * (prezzo / e - 1) - costo(c["ticker"]), _media(controllo)))
        motivi[motivo] += 1
    return {**_riassunto(chiusi), "sedute": sedute, "uscite": motivi, "in_corso": in_corso, "scartati": scartati}


def lungo(casi: list[dict], prezzi: dict, universo: list[str]) -> list[dict]:
    out = []
    for n in ORIZZONTI:
        chiusi, in_corso = [], 0
        for c in casi:
            w = _finestra(prezzi.get(c["ticker"]), c["data"], n)
            if w is None:
                in_corso += 1
                continue
            controllo = []
            for t in universo:
                u = _finestra(prezzi.get(t), c["data"], n)
                if u is not None and u["Open"].iloc[0] > 0:
                    controllo.append(100 * (float(u["Close"].iloc[-1] / u["Open"].iloc[0]) - 1) - costo(t))
            if controllo:
                chiusi.append((100 * (float(w["Close"].iloc[-1] / w["Open"].iloc[0]) - 1) - costo(c["ticker"]), _media(controllo)))
        out.append({**_riassunto(chiusi), "sedute": n, "in_corso": in_corso})
    return out


def calcola(righe: list[dict], prezzi: dict, universo: list[str], oggi: str) -> dict:
    """Solo numeri aggregati: nessun titolo nel risultato."""
    casi = primi_casi(righe)
    per = {l: [c for c in casi if c["livello"] == l] for l in ("breve", "medio", "core")}
    dal = min((c["data"] for c in casi), default=None)
    return {"calcolato": oggi, "dal": dal, "giorni": (pd.Timestamp(oggi) - pd.Timestamp(dal)).days if dal else 0,
            "casi_minimi": CASI_MINIMI, "giorni_minimi": GIORNI_MINIMI,
            "breve": operativo(per["breve"], prezzi, universo, SEDUTE["breve"]),
            "medio": operativo(per["medio"], prezzi, universo, SEDUTE["medio"]),
            "core": lungo(per["core"], prezzi, universo)}
