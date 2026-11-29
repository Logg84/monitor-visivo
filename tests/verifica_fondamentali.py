"""Test senza rete: profilo nei fondamentali, scelta dei titoli da scaricare, elenco screening da D1."""
import datetime as dt
import sys
import types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from basewatch import alert, fond, io as bio  # noqa: E402

fallimenti = 0


def ok(nome, cond):
    global fallimenti
    print(("✓ " if cond else "✗ ") + nome)
    if not cond:
        fallimenti += 1


# ── profilo: campi presi da Yahoo e descrizione troncata ────────────────────────────────────────
class _Fin:
    index = []


def _finto(info):
    class TK:
        def __init__(self, t):
            self.info = info
            self.financials = None
    sys.modules["yfinance"] = types.SimpleNamespace(Ticker=TK)


lunga = "Alfa  produce\nmaglieria di lusso. " * 80
_finto({"longName": "Alfa SpA", "quoteType": "EQUITY", "country": "Italy", "longBusinessSummary": lunga, "currency": "EUR"})
d = bio.fondamentali("ALFA.MI")
ok("profilo: tipo, paese e nome presi", d.get("quoteType") == "EQUITY" and d.get("country") == "Italy" and d.get("longName") == "Alfa SpA")
ok("profilo: descrizione compattata e troncata", len(d["longBusinessSummary"]) <= bio.SINTESI_MAX + 1 and "\n" not in d["longBusinessSummary"] and d["longBusinessSummary"].endswith("…"))
_finto({"quoteType": "ETF", "category": "Large Blend", "fundFamily": "Acme AM", "totalAssets": 2.5e9, "longBusinessSummary": "The fund tracks the Acme 100."})
e = bio.fondamentali("ACME.MI")
ok("ETF: categoria, emittente, patrimonio, descrizione breve intatta", e["category"] == "Large Blend" and e["fundFamily"] == "Acme AM" and e["totalAssets"] == 2.5e9 and e["longBusinessSummary"] == "The fund tracks the Acme 100.")
_finto({})
ok("Yahoo senza dati → {} (l'AI lo dichiara)", bio.fondamentali("NULLA.MI") == {})

# ── scelta dei titoli ─────────────────────────────────────────────────────────────────────────────
oggi = dt.date(2026, 11, 29)
ok("ordine: prima i titoli con card visibile, poi lo screening, senza doppioni", fond.ordine({"B", "A"}, ["C", "A", "D"]) == ["A", "B", "C", "D"])
file = {"A": {"v": fond.VERSIONE, "aggiornato": "2026-11-27", "dati": {"x": 1}},      # fresco
        "B": {"v": 2, "aggiornato": "2026-11-28", "dati": {"x": 1}},                   # versione vecchia (senza profilo)
        "C": {"v": fond.VERSIONE, "aggiornato": "2026-11-20", "dati": {"x": 1}},      # scaduto (9 giorni)
        "D": {"v": fond.VERSIONE, "aggiornato": "2026-11-28", "dati": {}},            # vuoto ma provato ieri
        "E": {"v": fond.VERSIONE, "aggiornato": "2026-11-26", "dati": {}}}            # vuoto, provato 3 giorni fa
lv = lambda t: file.get(t)  # noqa: E731
sel = fond.da_scaricare(["A", "B", "C", "D", "E", "F"], lv, oggi)
ok("scarica: versione vecchia, scaduti, vuoti da 2+ giorni, mai scaricati (F)", sel == ["B", "C", "E", "F"])
ok("non riscarica: fresco e vuoto provato ieri", "A" not in sel and "D" not in sel)
ok("tetto per giro rispettato, ordine mantenuto", fond.da_scaricare([f"T{i}" for i in range(400)], lambda t: None, oggi, tetto=150) == [f"T{i}" for i in range(150)])
ok("file illeggibile → si riscarica", fond.da_scaricare(["Z"], lambda t: {"aggiornato": "boh"}, oggi) == ["Z"])

# ── elenco screening da D1 ───────────────────────────────────────────────────────────────────────
class R:
    def __init__(self, j): self._j = j
    def json(self): return self._j


env = {"CF_ACCOUNT_ID": "a", "CF_D1_DATABASE_ID": "d", "CF_API_TOKEN": "t"}
res = alert.tickers_screening(env, post=lambda *a, **k: R({"success": True, "result": [{"results": [{"ticker": "BC.MI"}, {"ticker": "AAPL"}, {"ticker": "BC.MI"}]}]}))
ok("D1: ticker unici e ordinati", res == ["AAPL", "BC.MI"])
ok("D1 senza segreti → []", alert.tickers_screening({}) == [])
ok("D1 in errore → [] (la pulizia dei file non parte)", alert.tickers_screening(env, post=lambda *a, **k: R({"success": False})) == [])


def boom(*a, **k):
    raise RuntimeError("rete")


ok("D1 irraggiungibile → []", alert.tickers_screening(env, post=boom) == [])
print(f"\n{fallimenti} falliti" if fallimenti else "\ntutti ok")
sys.exit(1 if fallimenti else 0)
