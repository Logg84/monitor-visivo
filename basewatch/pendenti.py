"""
basewatch/pendenti.py — avvisi non consegnati, da ritentare al giro successivo.

Un'uscita dal range è un evento di TRANSIZIONE (non si rigenera) e il retest segna `retest_notificato` nello stato: se Telegram
non risponde nel momento dell'invio l'avviso andrebbe perso. Ogni avviso viene quindi scritto qui PRIMA dell'invio e tolto solo
quando è stato consegnato; quelli rimasti si ritentano ai giri successivi, per un tempo limitato.
Nel file ci sono solo i dati dell'evento (ticker, livelli, date): nessun Chat ID o indirizzo, il repo è pubblico.
"""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

ETA_MAX_GIORNI = 4          # oltre, l'avviso non ha più senso (il retest vale 3 giorni): si scarta e lo si dice nel log


def chiave(e: dict) -> str:
    return f"{e['tipo']}:{e['ticker']}:{e['tf']}:{e['data']}"


def carica(path: Path) -> list[dict]:
    try:
        v = json.loads(Path(path).read_text(encoding="utf-8"))
        return [x for x in v if isinstance(x, dict) and isinstance(x.get("evento"), dict)] if isinstance(v, list) else []
    except Exception:
        return []


def salva(path: Path, voci: list[dict]) -> None:
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(voci, indent=1, sort_keys=True, ensure_ascii=False, default=str), encoding="utf-8")
    tmp.replace(p)


def unisci(vecchi: list[dict], nuovi: list[dict], oggi: dt.date) -> tuple[list[dict], list[dict]]:
    """(da inviare, scartati perché troppo vecchi). I nuovi eventi si aggiungono ai pendenti senza doppioni (stessa chiave)."""
    per_chiave: dict[str, dict] = {}
    scartati: list[dict] = []
    for v in vecchi:
        try:
            if (oggi - dt.date.fromisoformat(str(v["dal"])[:10])).days > ETA_MAX_GIORNI:
                scartati.append(v)
                continue
            per_chiave[chiave(v["evento"])] = v
        except Exception:
            scartati.append(v)
    for e in nuovi:
        per_chiave.setdefault(chiave(e), {"evento": e, "dal": str(oggi), "tentativi": 0, "iscritti_ok": False})
    return list(per_chiave.values()), scartati
