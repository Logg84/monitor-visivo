"""Giro settimanale degli esiti delle proposte: D1 `proposte` + prezzi Yahoo → tabella `proposte_esiti` (solo aggregati).

REPO PUBBLICO: nei log solo conteggi e tipi di errore. Mai ticker, nomi o prezzi; nessun file scritto.
"""
from __future__ import annotations

import contextlib
import datetime as dt
import io
import json
import logging
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from basewatch import proposte_esiti as pe  # noqa: E402
from basewatch.allert_archivio import _post_rest  # noqa: E402
from scripts.proposte import MIN_TITOLI, scarica  # noqa: E402

DDL = "CREATE TABLE IF NOT EXISTS proposte_esiti (id INTEGER PRIMARY KEY, json TEXT NOT NULL, run_utc TEXT NOT NULL)"


def leggi_universo(percorso: Path = ROOT / "data" / "universo_indici.txt") -> list[str]:
    return [r.strip() for r in percorso.read_text(encoding="utf-8").splitlines() if r.strip() and not r.startswith("#")]


def leggi_righe(q) -> list[dict]:
    out = []
    for r in q("SELECT data, livello, ticker, stato, extra FROM proposte WHERE stato IN ('proposta','valida') ORDER BY data")["result"][0]["results"] or []:
        try:
            out.append({**r, "extra": json.loads(r["extra"])})
        except (TypeError, ValueError):
            continue
    return out


def main(env: dict | None = None, q=None, prezzi_fn=scarica, universo: list[str] | None = None, adesso: dt.datetime | None = None) -> int:
    env = dict(os.environ) if env is None else env
    if q is None:
        if not all(env.get(k) for k in ("CF_ACCOUNT_ID", "CF_API_TOKEN", "CF_D1_DATABASE_ID")):
            print("Secret di Cloudflare D1 mancanti: giro non eseguito.")
            return 1
        q = _post_rest(env)
    logging.getLogger("yfinance").setLevel(logging.CRITICAL + 1)
    adesso = adesso or dt.datetime.now(dt.timezone.utc)
    try:
        righe = leggi_righe(q)
        universo = universo or leggi_universo()
        casi = pe.primi_casi(righe)
        prezzi = {}
        if casi:
            anni = max(2, adesso.year - int(min(c["data"] for c in casi)[:4]) + 2)
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                prezzi = prezzi_fn(sorted(set(universo) | {c["ticker"] for c in casi}), anni)
            letti = sum(1 for t in universo if t in prezzi and not prezzi[t].empty)
            if letti < MIN_TITOLI * len(universo):
                print(f"Dati insufficienti: {letti} titoli di confronto su {len(universo)}. Nulla è stato scritto.")
                return 1
        esiti = pe.calcola(righe, prezzi, universo, adesso.date().isoformat())
        q(DDL)
        q("INSERT OR REPLACE INTO proposte_esiti (id, json, run_utc) VALUES (1,?,?)",
          [json.dumps(esiti), adesso.isoformat(timespec="seconds")])
    except Exception as e:
        print(f"Esiti non calcolati ({type(e).__name__}).")
        return 1
    print(f"Casi: {len(casi)}. Chiusi: breve {esiti['breve']['n']}, medio {esiti['medio']['n']}. Scritti in D1.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
