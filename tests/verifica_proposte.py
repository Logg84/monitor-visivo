"""Verifica su dati SINTETICI (nessuna rete) delle proposte core: punteggio, zone, scrittura e log senza nomi."""
import contextlib
import io
import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from basewatch import proposte_core as pc  # noqa: E402
import proposte  # noqa: E402


def check(nome, ok):
    print(("✓ " if ok else "✗ ") + nome)
    if not ok:
        raise SystemExit("CHECK FALLITO: " + nome)


def barre(close):
    i = pd.bdate_range("2020-01-01", periods=len(close))
    c = pd.Series(close, index=i, dtype=float)
    v = np.where(c.diff() > 0, 2000.0, 1000.0)
    v[-20:] = np.where(c.diff().iloc[-20:] > 0, 5000.0, 500.0)
    return pd.DataFrame({"Open": c, "High": c * 1.01, "Low": c * 0.99, "Close": c, "Volume": v}, index=i)


BUONI = {"currency": "USD", "operatingMargins": 0.3, "returnOnEquity": 0.3, "debito_netto_su_ebitda": 1.0,
         "revenueGrowth": 0.2, "forwardPE": 22}
# salita lunga, caduta del 30%, poi risalita di 30 sedute
giu = barre(np.concatenate([np.linspace(50, 200, 900), np.linspace(200, 135, 60), np.linspace(136, 150, 30)]))
alto = barre(np.linspace(50, 200, 990))
piatto = barre(np.full(990, 100.0))

s = pc.analizza(giu, piatto, BUONI)
check("caduta fermata con sconto e conti buoni: 6 punti, proposta", s["punti"] == 6 and s["stato"] == "proposta" and s["zona"] >= 1)
check("livelli delle tranche in ordine decrescente", s["livelli"] == sorted(s["livelli"], reverse=True))
a = pc.analizza(alto, piatto, BUONI)
check("ai massimi: fuori zona, niente proposta", a["zona"] == 0 and a["stato"] == "fuori zona" and not a["criteri"]["sconto"])
m = pc.analizza(giu, piatto, {})
check("conti mancanti: niente punto e avviso, mai inventati", m["criteri"]["conti"] is None and m["punti"] == 4
      and any("non disponibili" in x for x in m["avvisi"]))
check("storia corta: nessuna scheda", pc.analizza(giu.tail(200), piatto, BUONI) is None)
t = pc.analizza(giu, piatto, BUONI, trimestrale=pd.Timestamp("2026-01-10").date(), oggi=pd.Timestamp("2026-01-05").date())
check("avviso trimestrale vicina", any("trimestrale il 10/01" in x for x in t["avvisi"]))
check("banca: solo ROE e margine netto", pc.punto_conti({"returnOnEquity": 0.12, "profitMargins": 0.3}, True) is True)
tante = {f"T{i}": {"stato": "proposta", "punti": 6 - i % 2, "zona": 1, "calo": 10.0 + i} for i in range(6)}
check("al massimo 3 proposte", sum(x["stato"] == "proposta" for x in pc.scegli(tante).values()) == 3)

db = sqlite3.connect(":memory:")


def q(sql, params=None):
    db.execute(sql, params or [])


def prezzi(tickers):
    print("1 Failed download: ['MSFT']")   # imita yfinance: non deve arrivare nei log
    return {x: (piatto if x in pc.INDICI else giu) for x in tickers}


log = io.StringIO()
with contextlib.redirect_stdout(log), contextlib.redirect_stderr(log):
    cod = proposte.main({}, q, prezzi, lambda x: dict(BUONI), lambda x, o: None)
log = log.getvalue()
check("giro completo riuscito", cod == 0)
n, p = db.execute("SELECT COUNT(*), SUM(stato='proposta') FROM proposte").fetchone()
check("una riga per titolo, 3 proposte", n == len(pc.UNIVERSO) and p == 3)
check("log senza ticker né nomi", not any(u[1] in log or u[0] + "'" in log or f" {u[0]} " in log for u in pc.UNIVERSO)
      and "Failed download" not in log and "150" not in log)
check("Telegram mai senza PROPOSTE_CHAT_ID", proposte.invia("x", {"TELEGRAM_BOT_TOKEN": "t", "TELEGRAM_CHAT_ID": "1"}) is None)
check("messaggio con nessuna proposta", "Nessuna proposta" in proposte.messaggio({}, "2026-01-05"))
with contextlib.redirect_stdout(io.StringIO()):
    cod = proposte.main({}, q, lambda x: {}, lambda x: {}, lambda x, o: None)
check("Yahoo giù: esce con errore e non cancella il giro precedente", cod == 1
      and db.execute("SELECT COUNT(*) FROM proposte").fetchone()[0] == n)
check("extra è JSON valido", json.loads(db.execute("SELECT extra FROM proposte LIMIT 1").fetchone()[0])["punti"] >= 0)
