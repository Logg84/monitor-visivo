"""Verifica (nessuna rete) degli esiti degli allert a 5/20/60 sedute (29/11/2026)."""
import datetime as dt
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import pandas as pd  # noqa: E402

from basewatch import allert_archivio as aa, esiti_allert as E  # noqa: E402


def check(n, ok):
    print(("✓ " if ok else "✗ ") + n)
    if not ok:
        raise SystemExit("CHECK FALLITO: " + n)


IDX = pd.bdate_range("2026-01-01", periods=100)
S = pd.Series([100.0 + i for i in range(100)], index=IDX)     # chiusura = 100 + posizione
UTC = dt.timezone.utc
d = IDX[10].date()                                             # giorno dell'allert (posizione 10, chiusura 110)

# dopo la chiusura (22:30 UTC): riferimento = barra del giorno stesso
e = E.esiti_da_serie(S, dt.datetime(d.year, d.month, d.day, 22, 30, tzinfo=UTC))
check("allert dopo la chiusura: base = chiusura del giorno (110), +5 sedute = 115 → +4,55%", e[5] == (4.55, 110.0, 115.0, str(IDX[15].date())))
check("orizzonti 20 e 60 calcolati sulla barra giusta", e[20][2] == 130.0 and e[60][2] == 170.0 and e[60][3] == str(IDX[70].date()))
# prima della chiusura (07:00 UTC): barra del giorno non ancora chiusa → base = barra precedente
e = E.esiti_da_serie(S, dt.datetime(d.year, d.month, d.day, 7, 0, tzinfo=UTC))
check("allert del mattino: base = chiusura del giorno prima (109)", e[5][1] == 109.0 and e[5][2] == 114.0)
# serie corta: solo gli orizzonti maturati, nessuna stima
e = E.esiti_da_serie(S.iloc[:35], dt.datetime(d.year, d.month, d.day, 22, 30, tzinfo=UTC))
check("serie corta: solo +5 e +20, niente +60", sorted(e) == [5, 20])
check("serie con indice a fuso orario gestita", sorted(E.esiti_da_serie(S.tz_localize("UTC"), dt.datetime(d.year, d.month, d.day, 22, 30, tzinfo=UTC))) == [5, 20, 60])
check("serie vuota / allert prima dell'inizio dei dati → {}", E.esiti_da_serie(S.iloc[0:0], dt.datetime(2026, 3, 1, tzinfo=UTC)) == {} and E.esiti_da_serie(S, dt.datetime(2025, 1, 1, tzinfo=UTC)) == {})
check("base nulla o negativa → {}", E.esiti_da_serie(pd.Series([0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0], index=IDX[:7]), dt.datetime(2026, 1, 1, 22, 30, tzinfo=UTC)) == {})

# integrazione con SQLite al posto di D1
db = sqlite3.connect(":memory:"); db.row_factory = sqlite3.Row
def q(sql, params=None):
    cur = db.execute(sql, params or []); db.commit()
    return {"success": True, "result": [{"results": [dict(r) for r in cur.fetchall()] if cur.description else []}]}
ORA = dt.datetime(2026, 4, 5, 12, 0, tzinfo=UTC)
for s in aa.DDL: q(s)
def ins(chiave, creato, ticker): q("INSERT INTO allert (chiave, creato, tipo, ticker, testo) VALUES (?,?,?,?,?)", [chiave, creato, "segnale", ticker, "t"])
ins("a", f"{d}T22:30:00.000Z", "AAA"); ins("b", "2026-04-03T22:30:00.000Z", "AAA"); ins("c", f"{d}T22:30:00.000Z", None); ins("d", f"{d}T22:30:00.000Z", "ZZZ")
scaricati = []
def scarica(t): scaricati.append(t); return {"AAA": pd.DataFrame({"Close": S})}
n = E.calcola_e_scrivi(q, scarica, ORA)
check("scritti 3 esiti per l'allert vecchio (5/20/60), nessuno per quello di 2 giorni, senza ticker o senza prezzi", n == 3 and db.execute("SELECT COUNT(*) FROM allert_esiti").fetchone()[0] == 3)
check("scaricati solo i ticker utili (AAA e ZZZ), non il vuoto", scaricati == [["AAA", "ZZZ"]])
check("seconda esecuzione: nessun doppione", E.calcola_e_scrivi(q, scarica, ORA) == 0 and db.execute("SELECT COUNT(*) FROM allert_esiti").fetchone()[0] == 3)
check("esito memorizzato con rendimento, base, chiusura e data", dict(db.execute("SELECT * FROM allert_esiti WHERE giorni=5").fetchone())["rend"] == 4.55)
db.execute("DELETE FROM allert WHERE chiave='a'"); db.commit()
E.calcola_e_scrivi(q, scarica, ORA)
check("esiti di allert eliminati: ripuliti", db.execute("SELECT COUNT(*) FROM allert_esiti").fetchone()[0] == 0)
check("senza variabili CF_*: main() salta senza errori", E.main() == 0)
src = (ROOT / ".github" / "workflows" / "bases.yml").read_text(encoding="utf-8")
check("bases.yml: passo «Esiti allert» dopo il giro, non bloccante", "scripts/esiti_allert.py" in src and "continue-on-error: true" in src)

# ── titoli europei: allert delle 18:30 UTC, la chiusura del giorno è già nota (6/12/2026) ──
_s = pd.Series([100.0 + i for i in range(70)], index=pd.bdate_range("2026-01-05", periods=70))
_g = _s.index[10]
_c = dt.datetime(_g.year, _g.month, _g.day, 18, 30, tzinfo=UTC)
check("EU (.DE) alle 18:30 UTC: base = chiusura del giorno stesso", E.esiti_da_serie(_s, _c, (5,), ticker="SAP.DE")[5][1] == _s.iloc[10])
check("USA alle 18:30 UTC: base = chiusura del giorno prima (barra ancora aperta)", E.esiti_da_serie(_s, _c, (5,), ticker="AAPL")[5][1] == _s.iloc[9])
check("senza ticker: comportamento di prima (USA)", E.esiti_da_serie(_s, _c, (5,))[5][1] == _s.iloc[9])
check("EU alle 12:00 UTC: barra aperta, base = giorno prima", E.esiti_da_serie(_s, dt.datetime(_g.year, _g.month, _g.day, 12, 0, tzinfo=UTC), (5,), ticker="ENI.MI")[5][1] == _s.iloc[9])
check("BRK-B (trattino) è un titolo USA", E.ora_chiusura("BRK-B") == 21.5 and E.ora_chiusura("GSK.L") == 17.0 and E.ora_chiusura(None) == 21.5)
print("OK: verifica_esiti_allert")
