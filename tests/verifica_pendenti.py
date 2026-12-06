"""Verifica (nessuna rete): avvisi pendenti, retry di Telegram e stato conservato quando un titolo non si scarica (6/12/2026)."""
import datetime as dt
import importlib.util
import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from basewatch import io as bio, pendenti as pend  # noqa: E402


def check(n, ok):
    print(("✓ " if ok else "✗ ") + n)
    if not ok:
        raise SystemExit("CHECK FALLITO: " + n)


bio.time.sleep = lambda *_a: None

# ── pendenti.unisci ──
oggi = dt.date(2026, 12, 6)
e1 = {"tipo": "uscita_sopra", "ticker": "AAA", "tf": "1D", "data": "2026-12-05", "top": 10, "bottom": 8, "chiusura": 10.5}
e2 = {**e1, "ticker": "BBB"}
da, sc = pend.unisci([], [e1, e1], oggi)
check("unisci: nessun doppione sulla stessa chiave", len(da) == 1 and da[0]["dal"] == "2026-12-06" and da[0]["tentativi"] == 0 and sc == [])
vecchio = {"evento": e2, "dal": "2026-12-01", "tentativi": 3, "iscritti_ok": True}
da, sc = pend.unisci([vecchio, {"evento": e1, "dal": "2026-12-05", "tentativi": 1}], [e1], oggi)
check("unisci: troppo vecchio scartato, recente tenuto con i suoi tentativi", [v["evento"]["ticker"] for v in da] == ["AAA"] and da[0]["tentativi"] == 1 and len(sc) == 1)
tmp = Path(tempfile.mkdtemp())
check("carica: file assente o rotto → []", pend.carica(tmp / "no.json") == [] and (tmp / "x.json").write_text("{rotto") and pend.carica(tmp / "x.json") == [])
pend.salva(tmp / "p.json", da)
check("salva/carica: giro completo", pend.carica(tmp / "p.json") == da)


# ── Telegram: retry e nessuno stop sugli iscritti ──
class Rs:
    def __init__(self, codice, retry=0):
        self.status_code, self.ok, self.text, self._r = codice, codice < 400, "", retry
    def json(self): return {"parameters": {"retry_after": self._r}}


def con_post(fn, chat="P1,P2", iscritti=("I1",), foto=None, a="tutti"):
    chiamate = []
    def finto(url, **kw):
        c = (kw.get("json") or kw.get("data"))["chat_id"]
        chiamate.append((url.rsplit("/", 1)[1], c))
        return fn(url, c, len(chiamate))
    prec = bio.requests.post
    bio.requests.post = finto
    os.environ["TELEGRAM_BOT_TOKEN"], os.environ["TELEGRAM_CHAT_ID"] = "T", chat
    bio.registra_iscritti({"chat": list(iscritti), "email": []})
    try:
        return bio.invia_telegram_esito("X", foto, a), chiamate
    finally:
        bio.requests.post = prec


es, ch = con_post(lambda u, c, n: Rs(200))
check("tutto ok: principali e iscritti consegnati, 3 invii", es == {"principali": True, "iscritti": True} and len(ch) == 3)
es, ch = con_post(lambda u, c, n: Rs(429, 1) if n == 1 else Rs(200))
check("429 al primo tentativo → riprova e consegna", es["principali"] and len(ch) == 4)
es, ch = con_post(lambda u, c, n: Rs(503) if c == "P1" else Rs(200))
check("5xx persistente su P1 → principali False (3 tentativi), ma P2 e iscritti ricevono lo stesso",
      es == {"principali": False, "iscritti": True} and [c for _, c in ch].count("P1") == 3 and "P2" in [c for _, c in ch] and "I1" in [c for _, c in ch])
es, ch = con_post(lambda u, c, n: Rs(403) if c == "I1" else Rs(200))
check("iscritto che ha bloccato il bot (403): definitivo, nessun retry, non conta come errore", es == {"principali": True, "iscritti": True} and [c for _, c in ch].count("I1") == 1)
es, ch = con_post(lambda u, c, n: Rs(502) if c == "I1" else Rs(200))
check("errore temporaneo sugli iscritti → iscritti False (si ritenta solo per loro)", es == {"principali": True, "iscritti": False})
es, ch = con_post(lambda u, c, n: Rs(200), a="principali")
check("a='principali': nessun invio agli iscritti", [c for _, c in ch] == ["P1", "P2"])
es, ch = con_post(lambda u, c, n: Rs(200), a="iscritti")
check("a='iscritti': solo gli iscritti", [c for _, c in ch] == ["I1"])


def solleva(u, c, n):
    raise ConnectionError("giù")


es, ch = con_post(solleva)
check("rete giù: nessuna eccezione, principali False, nessuno stop (tutte le chat tentate)", es["principali"] is False and {c for _, c in ch} == {"P1", "P2", "I1"})
_prec = bio.requests.post
bio.requests.post = lambda url, **kw: Rs(200)
check("invia_telegram resta un booleano (True se consegnato alle chat dei secret)", bio.invia_telegram("x") is True)
bio.requests.post = lambda url, **kw: Rs(500)
check("invia_telegram: False se una chat dei secret non riceve", bio.invia_telegram("x") is False)
bio.requests.post = _prec

# ── run.py: stato conservato + pendenti, con rete finta ──
spec = importlib.util.spec_from_file_location("run_giro", ROOT / "scripts" / "run.py")
run = importlib.util.module_from_spec(spec)
spec.loader.exec_module(run)

idx = pd.bdate_range(end=pd.Timestamp.now().normalize() - pd.Timedelta(days=3), periods=400)
c = 100 + np.cumsum(np.random.default_rng(1).normal(0, 0.3, len(idx)))
serie = pd.DataFrame({"Open": c, "High": c * 1.01, "Low": c * 0.99, "Close": c}, index=idx)


def prepara():
    d = Path(tempfile.mkdtemp())
    (d / "data").mkdir(); (d / "sito").mkdir()
    run.DATA, run.SITO = d / "data", d / "sito"
    stato = {"BBB|1D": {"stato": "uscito_sopra", "top": 10.0, "bottom": 8.0, "uscito_il": "2026-12-01", "retest_notificato": "2026-12-01",
                        "manuale": True, "inizio": "2026-01-01", "barre": 30, "ampiezza": 0.2, "ultimo": 10.5},
             "ZZZ|1D": {"stato": "in_range", "top": 5.0, "bottom": 4.0, "barre": 20, "ampiezza": 0.2, "ultimo": 4.5, "inizio": "2026-01-01"}}
    (d / "data" / "bases.json").write_text(json.dumps(stato), encoding="utf-8")
    (d / "sito" / "serie").mkdir()
    (d / "sito" / "serie" / "BBB.json").write_text('{"1D":[]}', encoding="utf-8")
    return d


bio.candidati_dal_vecchio_portale = lambda *a, **k: ["AAA", "BBB"]          # ZZZ non è più richiesto
bio.iscritti_dal_privato = lambda *a, **k: {"chat": [], "email": []}
bio.scarica_giornalieri = lambda t, **k: {k_: serie for k_ in t if k_ != "BBB"}      # BBB NON si scarica (tutti gli altri sì)
bio.fondamentali = lambda t: {}
os.environ.update({"OLD_REPO": "o/r", "OLD_REPO_TOKEN": "t"})
for k in ("CF_ACCOUNT_ID", "CF_API_TOKEN", "CF_D1_DATABASE_ID", "SMTP_USER", "TEST_TELEGRAM", "TEST_EMAIL"):
    os.environ.pop(k, None)
os.environ.pop("TELEGRAM_BOT_TOKEN", None); os.environ.pop("TELEGRAM_CHAT_ID", None)

d = prepara()
assert run.main() == 0
st = json.loads((d / "data" / "bases.json").read_text())
check("titolo richiesto ma non scaricato: stato intatto (range, retest già avvisato, correzione a mano)",
      st["BBB|1D"]["retest_notificato"] == "2026-12-01" and st["BBB|1D"]["manuale"] is True and st["BBB|1D"]["top"] == 10.0)
check("titolo non più richiesto: tolto", "ZZZ|1D" not in st)
check("grafico del titolo non scaricato conservato", (d / "sito" / "serie" / "BBB.json").exists())

# pendenti: Telegram giù al primo giro, poi ok
d = prepara()
ev = {"tipo": "uscita_sopra", "ticker": "AAA", "tf": "1D", "data": "2026-12-05", "top": 110.0, "bottom": 90.0, "chiusura": 111.0, "inizio": "2026-01-01"}
pend.salva(d / "data" / "alert_pendenti.json", [{"evento": ev, "dal": str(dt.date.today()), "tentativi": 1, "iscritti_ok": False}])
os.environ["TELEGRAM_BOT_TOKEN"], os.environ["TELEGRAM_CHAT_ID"] = "T", "P1"
esito = {"codice": 503}
bio.requests.post = lambda url, **kw: Rs(esito["codice"])
assert run.main() == 0
p = pend.carica(d / "data" / "alert_pendenti.json")
check("Telegram giù: l'avviso resta pendente con un tentativo in più", len(p) == 1 and p[0]["evento"]["ticker"] == "AAA" and p[0]["tentativi"] == 2)
esito["codice"] = 200
assert run.main() == 0
check("Telegram di nuovo su: avviso consegnato e tolto dai pendenti", pend.carica(d / "data" / "alert_pendenti.json") == [])
print("OK: verifica_pendenti")
