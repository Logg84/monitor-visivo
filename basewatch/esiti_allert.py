"""
basewatch/esiti_allert.py — esito degli allert archiviati dopo 5, 20 e 60 sedute (28-29/11/2026).

Per ogni allert con un ticker calcola il rendimento semplice del titolo dal prezzo di riferimento (ultima chiusura nota
quando l'allert è partito) a N sedute dopo, e lo scrive nella tabella `allert_esiti` di D1; la pagina «Allert» lo mostra sotto
la scheda. SOLO INFORMAZIONE: rendimento grezzo, senza costi, senza confronto con l'indice, nessuna previsione, nessun consiglio.
Best-effort: ogni errore è un avviso, mai un fallimento del giro. Ritorna quanti esiti nuovi ha scritto.
"""
from __future__ import annotations

import datetime as dt
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from basewatch import allert_archivio as aa  # noqa: E402

ORIZZONTI = (5, 20, 60)
ORA_CHIUSURA_USA_UTC = 21.5      # un allert creato prima non può avere ancora la chiusura del giorno (barra aperta)
ORA_CHIUSURA_EUROPA_UTC = 17.0   # Euronext, Xetra, Milano, Londra, Madrid, Zurigo, Stoccolma chiudono entro le 16:30 UTC
SUFFISSI_EUROPA = (".MI", ".PA", ".DE", ".MC", ".AS", ".L", ".SW", ".ST", ".BR")


def ora_chiusura(ticker: str | None) -> float:
    """Ora UTC dopo la quale la barra del giorno è chiusa: 17:00 per i titoli europei (suffisso di borsa), 21:30 per gli altri."""
    return ORA_CHIUSURA_EUROPA_UTC if ticker and str(ticker).upper().endswith(SUFFISSI_EUROPA) else ORA_CHIUSURA_USA_UTC


def _creato(s: str) -> dt.datetime:
    return dt.datetime.fromisoformat(str(s).replace("Z", "+00:00")).astimezone(dt.timezone.utc)


def esiti_da_serie(close: pd.Series, creato: dt.datetime, orizzonti=ORIZZONTI, ticker: str | None = None) -> dict:
    """{giorni: (rend_pct, base, chiuso, data_barra)} per gli orizzonti già maturati.
    Riferimento = ultima chiusura con data < giorno dell'allert (se partito prima della chiusura della borsa del titolo, 21:30 UTC
    per gli USA e 17:00 UTC per l'Europa: la barra del giorno è ancora aperta) oppure ≤ giorno dell'allert (se partito dopo la chiusura). Solo barre realmente presenti: nessuna stima."""
    s = close.dropna().astype(float)
    if s.empty:
        return {}
    idx = pd.DatetimeIndex(s.index)
    idx = idx.tz_localize(None) if idx.tz is not None else idx
    s.index = idx.normalize()
    giorno = pd.Timestamp(creato.date())
    dopo_chiusura = creato.hour + creato.minute / 60 >= ora_chiusura(ticker)
    pos = int(s.index.searchsorted(giorno, side="right" if dopo_chiusura else "left")) - 1
    if pos < 0:
        return {}
    base = float(s.iloc[pos])
    if base <= 0:
        return {}
    out = {}
    for g in orizzonti:
        if pos + g < len(s):
            c = float(s.iloc[pos + g])
            out[g] = (round((c / base - 1) * 100, 2), round(base, 4), round(c, 4), str(s.index[pos + g].date()))
    return out


def _righe(j: dict) -> list[dict]:
    try:
        return j["result"][0]["results"] or []
    except Exception:
        return []


def calcola_e_scrivi(q, scarica, ora: dt.datetime | None = None) -> int:
    """`q(sql, params)` esegue SQL su D1 (aa._post_rest); `scarica(tickers)` → {ticker: DataFrame con Close}."""
    ora = ora or dt.datetime.now(dt.timezone.utc)
    for s in aa.DDL:
        q(s)
    limite = (ora - dt.timedelta(days=aa.GIORNI_MEMORIA)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    allert = _righe(q("SELECT id, creato, ticker FROM allert WHERE ticker IS NOT NULL AND ticker <> '' AND creato >= ?", [limite]))
    fatti = {(r["allert_id"], r["giorni"]) for r in _righe(q("SELECT allert_id, giorni FROM allert_esiti"))}
    # solo allert con almeno un orizzonte mancante e già abbastanza vecchi (≥ 6 giorni di calendario per le 5 sedute)
    da_fare = [a for a in allert if any((a["id"], g) not in fatti for g in ORIZZONTI) and (ora - _creato(a["creato"])).days >= 6]
    if not da_fare:
        return 0
    prezzi = scarica(sorted({a["ticker"] for a in da_fare}))
    n = 0
    for a in da_fare:
        df = prezzi.get(a["ticker"])
        if df is None or "Close" not in df.columns:
            continue
        for g, (rend, base, chiuso, data) in esiti_da_serie(df["Close"], _creato(a["creato"]), ticker=a["ticker"]).items():
            if (a["id"], g) in fatti:
                continue
            q("INSERT OR IGNORE INTO allert_esiti (allert_id, giorni, rend, base, chiuso, data) VALUES (?,?,?,?,?,?)", [a["id"], g, rend, base, chiuso, data])
            n += 1
    q("DELETE FROM allert_esiti WHERE allert_id NOT IN (SELECT id FROM allert)")
    return n


def main() -> int:
    import os
    env = os.environ
    if not all(env.get(k) for k in ("CF_ACCOUNT_ID", "CF_API_TOKEN", "CF_D1_DATABASE_ID")):
        print("esiti allert: variabili CF_* assenti, salto")
        return 0
    try:
        from basewatch import io as bio
        n = calcola_e_scrivi(aa._post_rest(env), lambda t: bio.scarica_giornalieri(t, anni=1))
        print(f"esiti allert: {n} nuovi")
    except Exception as e:
        print(f"⚠️ esiti allert non aggiornati: {type(e).__name__}: {e}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
