"""basewatch/fond.py — quali titoli (ri)scaricare per i fondamentali e il profilo mostrati dall'analisi AI.

Prima i fondamentali si scaricavano solo per i titoli con una card di range visibile: gli altri (es. i titoli dello
screening senza base) risultavano «non disponibili» anche se Yahoo li ha. Ora si copre tutto l'elenco dello screening,
con un tetto di scaricamenti per notte (Yahoo è lento) e i titoli con una card visibile per primi.
"""
from __future__ import annotations

import datetime as dt

VERSIONE = 3            # 3 = con profilo (cosa fa l'emittente); le versioni precedenti si rinnovano
GIORNI_VALIDITA = 7     # i bilanci cambiano di rado
GIORNI_RIPROVA = 2      # titolo senza dati: si riprova dopo 2 giorni, non a ogni giro
TETTO_NOTTE = 150       # scaricamenti al massimo per ogni giro


def ordine(visibili, screening) -> list[str]:
    """Titoli da coprire: prima quelli con una card visibile, poi il resto dello screening (senza doppioni)."""
    v = sorted(set(visibili))
    visti = set(v)
    return v + [t for t in sorted(set(screening)) if t not in visti]


def da_scaricare(titoli, leggi_vecchio, oggi: dt.date, tetto: int = TETTO_NOTTE) -> list[str]:
    """`leggi_vecchio(ticker)` → dict del file esistente ({aggiornato, dati, v}) oppure None. Mantiene l'ordine di `titoli`."""
    out: list[str] = []
    for t in titoli:
        if len(out) >= tetto:
            break
        v = leggi_vecchio(t)
        try:
            eta = (oggi - dt.date.fromisoformat(str(v["aggiornato"])[:10])).days
            if v.get("v") == VERSIONE and eta < (GIORNI_VALIDITA if v.get("dati") else GIORNI_RIPROVA):
                continue
        except Exception:
            pass
        out.append(t)
    return out
