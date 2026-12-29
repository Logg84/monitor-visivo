"""Backtest della parte PREZZO del punteggio core (caduta, volumi, sconto, forza) con la stessa funzione del giro giornaliero.

Conti e P/E storici non sono disponibili: restano fuori. Ogni 5 sedute si calcola la scheda usando solo dati precedenti, poi si
misura il rendimento a 60/126/252 sedute meno l'indice. «vantaggio» = quel numero meno la media dello stesso titolo in tutte le
date (toglie il fatto che l'universo è stato scelto oggi, tra chi è andato bene). Universo e risultati sono pubblici.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import pandas as pd  # noqa: E402

from basewatch import proposte_core as pc  # noqa: E402

ORIZZONTI = (60, 126, 252)
PASSO = 5
FINESTRA = 2520   # come il giro dal vivo: 10 anni


def osservazioni(df: pd.DataFrame, indice: pd.DataFrame, ticker: str) -> list[dict]:
    idx = indice["Close"].reindex(df.index).ffill()
    c, out = df["Close"], []
    for i in range(pc.MIN_BARRE, len(df) - min(ORIZZONTI), PASSO):
        s = pc.analizza(df.iloc[max(0, i + 1 - FINESTRA):i + 1], indice.loc[:df.index[i]], {})
        if not s:
            continue
        r = {"ticker": ticker, "data": df.index[i], "zona": s["zona"], "caduta": bool(s["criteri"]["caduta"]), "punti": s["punti"]}
        for h in ORIZZONTI:
            if i + h < len(df):
                r[f"e{h}"] = 100 * ((c.iloc[i + h] / c.iloc[i] - 1) - (idx.iloc[i + h] / idx.iloc[i] - 1))
        out.append(r)
    return out


REGOLE = {
    "tutte le date": lambda o: o["zona"] >= 0,
    "zona 1+": lambda o: o["zona"] >= 1,
    "zona 2+": lambda o: o["zona"] >= 2,
    "zona 3": lambda o: o["zona"] >= 3,
    "zona 1+ e caduta fermata": lambda o: (o["zona"] >= 1) & o["caduta"],
    "zona 1+, caduta, 3 punti prezzo su 4": lambda o: (o["zona"] >= 1) & o["caduta"] & (o["punti"] >= 3),
    "zona 1+, caduta, 4 punti prezzo su 4": lambda o: (o["zona"] >= 1) & o["caduta"] & (o["punti"] >= 4),
}


def riepilogo(o: pd.DataFrame) -> list[str]:
    for h in ORIZZONTI:
        o[f"v{h}"] = o[f"e{h}"] - o.groupby("ticker")[f"e{h}"].transform("mean")
    anni = sorted(o["data"].dt.year.unique())
    tagli = [anni[0], anni[len(anni) // 3], anni[2 * len(anni) // 3], anni[-1] + 1]
    righe = []
    for nome, regola in REGOLE.items():
        x = o[regola(o)]
        for h in ORIZZONTI:
            y = x.dropna(subset=[f"e{h}"])
            if y.empty:
                righe.append(f"{nome:40} {h:>3}g n=0")
                continue
            parti = [y[(y["data"].dt.year >= a) & (y["data"].dt.year < b)][f"v{h}"].mean() for a, b in zip(tagli, tagli[1:])]
            righe.append(f"{nome:40} {h:>3}g n={len(y):6} vs_indice={y[f'e{h}'].mean():7.2f} vantaggio={y[f'v{h}'].mean():6.2f} "
                         f"positivi={(y[f'e{h}'] > 0).mean():4.0%} per_periodo=" + "/".join(f"{p:.1f}" for p in parti))
    return [f"periodi: {tagli[0]}-{tagli[1] - 1} / {tagli[1]}-{tagli[2] - 1} / {tagli[2]}-{tagli[3] - 1}"] + righe


def main() -> int:
    from proposte import scarica
    prezzi = scarica([u[0] for u in pc.UNIVERSO] + pc.INDICI, anni=20)
    o = []
    for ticker, _, indice, _ in pc.UNIVERSO:
        if ticker in prezzi and indice in prezzi:
            o += osservazioni(prezzi[ticker], prezzi[indice], ticker)
    print(f"Titoli letti: {len(set(r['ticker'] for r in o))} su {len(pc.UNIVERSO)}; osservazioni: {len(o)}")
    if not o:
        return 1
    print("\n".join(riepilogo(pd.DataFrame(o))))
    return 0


if __name__ == "__main__":
    sys.path.insert(0, str(ROOT / "scripts"))
    sys.exit(main())
