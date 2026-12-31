"""Proposte «core» (lungo periodo, grandi aziende): universo, punteggio di ripartenza 0-6 e zone di ingresso.

Solo calcolo, nessuna rete e nessuna stampa (repo pubblico: i risultati vanno in D1, mai in file o nei log).
Regole NON ancora validate da un backtest: il punteggio serve a ordinare, non è una prova di vantaggio.

Punteggio (un punto ciascuno):
  1 caduta    la caduta si è fermata: chiusura sopra la media a 20 giorni, oppure minimo degli ultimi 20 giorni più alto dei 20 precedenti
  2 volumi    quota di volume nelle sedute positive (20g) > 50% e in aumento, oppure tenuta sopra la zona di maggior volume (2 anni)
  3 sconto    calo dal massimo a 52 settimane pari o oltre la soglia della prima tranche (storia del titolo stesso)
  4 forza     rendimento a 20 giorni migliore dell'indice del suo mercato
  5 conti     almeno 3 criteri di solidità su quelli disponibili (margine operativo, ROE, debito, crescita ricavi)
  6 prezzo    P/E atteso <= 25, oppure <= 35 con ricavi in crescita di almeno il 15%
"""
from __future__ import annotations

import datetime as dt

import pandas as pd

# (ticker Yahoo, nome, indice di confronto, banca/holding)
UNIVERSO: list[tuple[str, str, str, bool]] = [
    *[(t, n, "^GSPC", b) for t, n, b in (
        ("MSFT", "Microsoft", False), ("GOOGL", "Alphabet", False), ("NVDA", "Nvidia", False), ("V", "Visa", False),
        ("LLY", "Eli Lilly", False), ("META", "Meta", False), ("AMZN", "Amazon", False), ("AAPL", "Apple", False),
        ("AVGO", "Broadcom", False), ("TSM", "TSMC", False), ("MA", "Mastercard", False), ("COST", "Costco", False),
        ("WMT", "Walmart", False), ("JPM", "JPMorgan", True), ("BRK-B", "Berkshire Hathaway", True),
        ("JNJ", "Johnson & Johnson", False), ("PG", "Procter & Gamble", False), ("KO", "Coca-Cola", False),
        ("ORCL", "Oracle", False), ("NFLX", "Netflix", False), ("ANT", "Anthropic", False), ("SPCX", "SpaceX", False))],
    *[(t, n, "^STOXX", False) for t, n in (
        ("ASML.AS", "ASML"), ("SAP.DE", "SAP"), ("MC.PA", "LVMH"), ("RMS.PA", "Hermès"), ("NOVO-B.CO", "Novo Nordisk"))],
]
INDICI = sorted({u[2] for u in UNIVERSO})

PERCENTILI = (0.70, 0.85, 0.95)   # tranche 1, 2, 3: calo più profondo di quello del 70/85/95% delle giornate passate
MIN_BARRE = 504                   # due anni: sotto, la storia del calo non dice nulla (niente tranche)
MIN_BARRE_NUOVA = 25              # neo quotate: scheda ridotta, mai «proposta»
PUNTI_PROPOSTA = 4
MAX_PROPOSTE = 5   # dal 1/1/2027 (prima 3)
GIORNI_TRIMESTRALE = 10


def cali(close: pd.Series) -> pd.Series:
    """Calo (numero positivo, 0.20 = -20%) dal massimo delle ultime 252 sedute."""
    return 1 - close / close.rolling(252, min_periods=60).max()


def soglie_calo(close: pd.Series) -> list[float]:
    d = cali(close).dropna()
    return [float(d.quantile(p)) for p in PERCENTILI]


def zona_volume(df: pd.DataFrame, barre: int = 504, fasce: int = 30) -> float | None:
    """Prezzo centrale della fascia con più volume scambiato negli ultimi 2 anni."""
    d = df.tail(barre)
    d = d[d["Volume"] > 0]
    if len(d) < 100 or d["Close"].max() <= d["Close"].min():
        return None
    f = pd.cut(d["Close"], fasce)
    somme = d.groupby(f, observed=False)["Volume"].sum()
    return float(somme.idxmax().mid)


def quota_acquisti(df: pd.DataFrame) -> float | None:
    su = df["Close"].diff() > 0
    tot = float(df["Volume"].iloc[1:].sum())
    return float(df["Volume"][su].sum()) / tot if tot > 0 else None


def punto_volumi(df: pd.DataFrame, poc: float | None) -> bool:
    ora, prima = quota_acquisti(df.tail(21)), quota_acquisti(df.iloc[-41:-20])
    crescita = ora is not None and prima is not None and ora > 0.5 and ora > prima
    close, minimo = float(df["Close"].iloc[-1]), float(df["Low"].tail(10).min())
    tenuta = poc is not None and poc <= close <= poc * 1.08 and minimo >= poc * 0.97
    return bool(crescita or tenuta)


def punto_conti(f: dict, banca: bool) -> bool | None:
    """True/False, None se i dati non bastano."""
    def c(k, prova):
        v = f.get(k)
        return None if v is None else bool(prova(v))
    if banca:
        prove = [c("returnOnEquity", lambda v: v >= 0.10), c("profitMargins", lambda v: v >= 0.15)]
        note = [p for p in prove if p is not None]
        return all(note) if len(note) == 2 else None
    prove = [c("operatingMargins", lambda v: v >= 0.15), c("returnOnEquity", lambda v: v >= 0.15),
             c("debito_netto_su_ebitda", lambda v: v <= 3), c("revenueGrowth", lambda v: v > 0)]
    note = [p for p in prove if p is not None]
    return sum(note) >= 3 if len(note) >= 3 else None


def punto_prezzo(f: dict) -> bool | None:
    pe = f.get("forwardPE")
    if pe is None:
        return None
    return bool(0 < pe <= 25 or (0 < pe <= 35 and (f.get("revenueGrowth") or 0) >= 0.15))


def analizza(df: pd.DataFrame, indice: pd.DataFrame | None, f: dict, banca: bool = False,
             trimestrale: dt.date | None = None, oggi: dt.date | None = None) -> dict | None:
    """Scheda di un titolo, oppure None se la storia è troppo corta. Sotto due anni: «nuova quotazione», senza tranche."""
    df = df.dropna(subset=["Close", "Low"])
    if len(df) < MIN_BARRE_NUOVA:
        return None
    nuova = len(df) < MIN_BARRE
    oggi = oggi or dt.date.today()
    close = df["Close"]
    prezzo = float(close.iloc[-1])
    massimo = float(close.tail(252).max())
    calo = 1 - prezzo / massimo
    if nuova:
        massimo = float(close.max())   # dal massimo dalla quotazione
        calo = 1 - prezzo / massimo
    soglie = [] if nuova else soglie_calo(close)
    zona = sum(calo >= s and s > 0 for s in soglie)
    sma20, sma200 = float(close.tail(20).mean()), float(close.tail(200).mean())
    poc = zona_volume(df)
    forza = None
    if indice is not None and len(indice) > 21:
        forza = float((prezzo / close.iloc[-21] - 1) - (indice["Close"].iloc[-1] / indice["Close"].iloc[-21] - 1))
    criteri = {
        "caduta": bool(prezzo > sma20 or df["Low"].tail(20).min() > df["Low"].iloc[-40:-20].min()),
        "volumi": punto_volumi(df, poc),
        "sconto": None if nuova else zona >= 1,
        "forza": None if forza is None else forza > 0,
        "conti": punto_conti(f, banca),
        "prezzo": punto_prezzo(f),
    }
    punti = sum(v is True for v in criteri.values())
    avvisi = []
    giorni = None if trimestrale is None else (trimestrale - oggi).days
    if giorni is not None and 0 <= giorni <= GIORNI_TRIMESTRALE:
        avvisi.append(f"trimestrale il {trimestrale:%d/%m} (fra {giorni} giorni)")
    mancanti = [k for k, v in criteri.items() if v is None]
    if mancanti:
        avvisi.append("dati non disponibili: " + ", ".join(mancanti))
    if nuova:
        avvisi.insert(0, f"quotata da {len(df)} sedute: storia troppo corta per le tranche")
        sma200 = None
    stato = "nuova quotazione" if nuova else "proposta" if zona >= 1 and criteri["caduta"] and punti >= PUNTI_PROPOSTA else "attesa" if zona >= 1 else "fuori zona"
    return {
        "punti": punti, "stato": stato, "zona": zona, "criteri": criteri, "avvisi": avvisi,
        "data_prezzo": str(df.index[-1])[:10], "prezzo": round(prezzo, 2), "valuta": f.get("currency"),
        "calo": round(calo * 100, 1), "soglie_calo": [round(s * 100, 1) for s in soglie],
        "livelli": [round(massimo * (1 - s), 2) for s in soglie],
        "sma200": None if sma200 is None else round(sma200, 2), "zona_volume": None if poc is None else round(poc, 2),
        "pe_atteso": f.get("forwardPE"), "margine_operativo": f.get("operatingMargins"),
        "roe": f.get("returnOnEquity"), "crescita_ricavi": f.get("revenueGrowth"),
    }


def scegli(schede: dict[str, dict]) -> dict[str, dict]:
    """Tiene al massimo MAX_PROPOSTE «proposta» (punti, poi zona, poi calo); le altre restano «valida»."""
    ordine = sorted((t for t, s in schede.items() if s["stato"] == "proposta"),
                    key=lambda t: (-schede[t]["punti"], -schede[t]["zona"], -schede[t]["calo"], t))
    for t in ordine[MAX_PROPOSTE:]:
        schede[t]["stato"] = "valida"
    return schede
