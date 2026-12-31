"""Esiti delle proposte su dati sintetici (nessuna rete)."""
import contextlib
import datetime as dt
import io
import json
import sqlite3
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from basewatch import proposte_esiti as pe  # noqa: E402
from scripts import proposte_esiti as job  # noqa: E402

ko = []


def check(nome, ok):
    print(("✓ " if ok else "✗ ") + nome)
    if not ok:
        ko.append(nome)


i = pd.bdate_range("2027-01-04", periods=70)


def serie(passo):
    c = pd.Series([100 + passo * k for k in range(len(i))], index=i, dtype=float)
    return pd.DataFrame({"Open": c, "High": c + 0.5, "Low": c - 0.5, "Close": c})


su, piatta = serie(1.0), serie(0.0)
g = str(i[1].date())
x = {"data_prezzo": str(i[0].date()), "prezzo": 100, "stop": 95, "obiettivo": 106}
riga = lambda data, livello, stato="proposta", extra=x: {"data": data, "livello": livello, "ticker": "ZZUP", "stato": stato, "extra": extra}
righe = [riga(g, "breve"), riga(str(i[2].date()), "breve"), riga(g, "core", "valida"), riga(g, "medio", "da confermare")]
check("un caso per titolo e livello, solo proposta/valida", [(c["livello"], c["data"]) for c in pe.primi_casi(righe)] == [("breve", g), ("core", g)])
e = pe.calcola(righe, {"ZZUP": su, "ZZFLAT": piatta}, ["ZZFLAT"], "2027-04-12")
b = e["breve"]
check("breve: obiettivo raggiunto, netto costi, contro il confronto", b["n"] == 1 and b["uscite"]["obiettivo"] == 1 and abs(b["medio"] - (100 * (106 / 101 - 1) - 0.2)) < 0.01 and abs(b["confronto"] + 0.2) < 0.01)
check("lungo: 20 e 60 sedute chiuse, 252 in corso", [r["n"] for r in e["core"]] == [1, 1, 0] and e["core"][2]["in_corso"] == 1)
check("nessun titolo nel risultato", "ZZ" not in json.dumps(e))
check("stop prima dell'obiettivo nella stessa seduta", pe.uscita(su.head(1), 99.6, 100.4)[1] == "stop")
corta = pe.calcola([riga(g, "breve")], {"ZZUP": su.head(5), "ZZFLAT": piatta}, ["ZZFLAT"], "2027-01-12")["breve"]
check("finestra incompleta: in corso, non contato", corta["n"] == 0 and corta["in_corso"] == 1)
mezzo = {**x, "prezzo": 200, "stop": 190, "obiettivo": 212}
check("frazionamento: stop e obiettivo riportati alla base nuova", pe.calcola([riga(g, "breve", extra=mezzo)], {"ZZUP": su, "ZZFLAT": piatta}, ["ZZFLAT"], g)["breve"]["medio"] == b["medio"])

db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE proposte (data TEXT, livello TEXT, ticker TEXT, stato TEXT, extra TEXT)")
db.execute("INSERT INTO proposte VALUES (?,?,?,?,?)", (g, "breve", "ZZUP", "proposta", json.dumps(x)))


def q(sql, params=None):
    cur = db.execute(sql, params or [])
    nomi = [d[0] for d in cur.description or []]
    return {"result": [{"results": [dict(zip(nomi, r)) for r in cur.fetchall()]}]}


buf = io.StringIO()
with contextlib.redirect_stdout(buf):
    esito = job.main({}, q, lambda t, anni: {"ZZUP": su, "ZZFLAT": piatta}, ["ZZFLAT"], dt.datetime(2027, 4, 12, tzinfo=dt.timezone.utc))
check("giro: scrive in D1 e non nomina titoli", esito == 0 and "ZZ" not in buf.getvalue() and json.loads(db.execute("SELECT json FROM proposte_esiti").fetchone()[0])["breve"]["n"] == 1)
with contextlib.redirect_stdout(io.StringIO()):
    check("confronto mancante: fallisce senza scrivere", job.main({}, q, lambda t, anni: {}, ["ZZFLAT"]) == 1)
sys.exit(1 if ko else 0)
