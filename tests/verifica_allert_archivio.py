"""Verifica (nessuna rete) dell'archivio allert: scrittura in D1, deduplica, pulizia a 90 giorni, best-effort (28/11/2026)."""
import datetime as dt
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from basewatch import allert_archivio as A  # noqa: E402


def check(n, ok):
    print(("✓ " if ok else "✗ ") + n)
    if not ok:
        raise SystemExit("CHECK FALLITO: " + n)


def nuovo_db():
    db = sqlite3.connect(":memory:")
    chiamate = []

    def q(sql, params=None):
        chiamate.append(sql)
        db.execute(sql, params or [])
        db.commit()
        return {"success": True}
    A._pronto.clear()
    return db, q, chiamate


ORA = dt.datetime(2026, 11, 28, 18, 0, tzinfo=dt.timezone.utc)
db, q, ch = nuovo_db()
T = "📈 AAPL segnale 5/6\n[Grafico](https://www.tradingview.com/chart/?symbol=NASDAQ:AAPL) *forte*"
check("archivia → True", A.archivia(T, "segnale", "AAPL", ora=ORA, env={}, q=q) is True)
r = db.execute("SELECT tipo, ticker, testo, link, creato FROM allert").fetchall()
check("una riga con tipo, ticker, data UTC", len(r) == 1 and r[0][0] == "segnale" and r[0][1] == "AAPL" and r[0][4] == "2026-11-28T18:00:00.000Z")
check("markdown ripulito: «testo: url» e senza asterischi", "Grafico: https://www.tradingview.com" in r[0][2] and "*" not in r[0][2])
check("link TradingView estratto dal testo", r[0][3] == "https://www.tradingview.com/chart/?symbol=NASDAQ:AAPL")
check("stesso allert, stesso giorno → nessun doppione", A.archivia(T, "segnale", "AAPL", ora=ORA, env={}, q=q) is True and db.execute("SELECT COUNT(*) FROM allert").fetchone()[0] == 1)
check("schema preparato una volta sola per processo", sum(1 for s in ch if s.startswith("CREATE TABLE IF NOT EXISTS allert (")) == 1)
A.archivia(T, "segnale", "AAPL", ora=ORA + dt.timedelta(days=1), env={}, q=q)
check("stesso testo il giorno dopo → riga nuova", db.execute("SELECT COUNT(*) FROM allert").fetchone()[0] == 2)
A.archivia("x", "boh", None, ora=ORA, env={}, q=q)
check("tipo sconosciuto → «altro»", db.execute("SELECT tipo FROM allert WHERE testo='x'").fetchone()[0] == "altro")
A.archivia("custom", "range", "ZZZ", link="https://www.tradingview.com/chart/?symbol=ZZZ", chiave="K1", ora=ORA, env={}, q=q)
A.archivia("custom2", "range", "ZZZ", chiave="K1", ora=ORA, env={}, q=q)
check("chiave esplicita: la seconda con la stessa chiave è ignorata", db.execute("SELECT testo FROM allert WHERE chiave='K1'").fetchall() == [("custom",)])
check("testo vuoto → False, nessuna riga", A.archivia("   ", "altro", env={}, q=q) is False)
A.archivia("z" * 9000, "altro", "LONG", ora=ORA, env={}, q=q)
check("testo troncato a 3000", db.execute("SELECT LENGTH(testo) FROM allert WHERE ticker='LONG'").fetchone()[0] == 3000)

# pulizia a 90 giorni, con i commenti
db, q, ch = nuovo_db()
A.archivia("vecchio", "segnale", "OLD", ora=ORA - dt.timedelta(days=100), env={}, q=q)
vid = db.execute("SELECT id FROM allert").fetchone()[0]
db.execute("INSERT INTO allert_commenti (allert_id,email,nome,testo,creato) VALUES (?,?,?,?,?)", (vid, "a@x.it", "A", "c", "2026-08-01T00:00:00.000Z"))
A.archivia("recente", "segnale", "NEW", ora=ORA, env={}, q=q)
check("allert oltre 90 giorni e relativi commenti eliminati alla scrittura successiva",
      db.execute("SELECT ticker FROM allert").fetchall() == [("NEW",)] and db.execute("SELECT COUNT(*) FROM allert_commenti").fetchone()[0] == 0)

# best-effort
check("senza variabili CF_*: False e nessuna eccezione", A.archivia("t", env={}) is False)
def rotto(sql, params=None):
    raise RuntimeError("giù")
A._pronto.clear()
check("errore di rete: False e nessuna eccezione", A.archivia("t", "altro", env={}, q=rotto) is False)
check("repo privato: stesso file", (ROOT.parent / "monitor-trading-marco" / "core" / "allert_archivio.py").read_text(encoding="utf-8") == (ROOT / "basewatch" / "allert_archivio.py").read_text(encoding="utf-8")
      if (ROOT.parent / "monitor-trading-marco" / "core").exists() else True)


# helper per gli alert dello screening (usato dal repo privato; il file è identico nei due repo)
check("tipi: REVERSAL/SIFREDIANA → segnale, REGIME_CHANGE → regime, INSIDER_* → insider, TRIMESTRALE_* → evento",
      [A.tipo_da_alert(x) for x in ("REVERSAL_GREEN", "SIFREDIANA", "REGIME_CHANGE", "INSIDER_CLUSTER", "TRIMESTRALE_IMMINENTE")] == ["segnale", "segnale", "regime", "insider", "evento"])
check("livelli personali (LIVELLO_*): mai archiviati", A.tipo_da_alert("LIVELLO_L1") is None)
db, q, ch = nuovo_db()
check("archivia_alert: salva con chiave tipo:ticker:regime:giorno",
      A.archivia_alert({"type": "REVERSAL_GREEN", "ticker": "AAPL", "text": "AAPL 5/6"}, ora=ORA, env={}, q=q) is True
      and db.execute("SELECT chiave, tipo FROM allert").fetchall() == [("AAPL:REVERSAL_GREEN::2026-11-28", "segnale")])
check("lo stesso alert per un secondo utente nello stesso giorno: nessun doppione",
      A.archivia_alert({"type": "REVERSAL_GREEN", "ticker": "AAPL", "text": "AAPL 5/6 (altra copia)"}, ora=ORA, env={}, q=q) is True and db.execute("SELECT COUNT(*) FROM allert").fetchone()[0] == 1)
check("archivia_alert su un livello personale: False e nessuna riga",
      A.archivia_alert({"type": "LIVELLO_L1", "ticker": "AAPL", "text": "livello personale"}, ora=ORA, env={}, q=q) is False and db.execute("SELECT COUNT(*) FROM allert").fetchone()[0] == 1)

src = (ROOT / "scripts" / "run.py").read_text(encoding="utf-8")
check("run.py: archivia dopo l'invio riuscito, con chiave tipo:ticker:tf:data", "aa.archivia(testo," in src and 'chiave=f"{e[\'tipo\']}:{e[\'ticker\']}:{e[\'tf\']}:{e[\'data\']}"' in src and "if ok:" in src)
print("OK: verifica_allert_archivio")
