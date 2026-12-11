"""Verifica su dati SINTETICI (nessuna rete) del giro «prezzi live»: barra di oggi, fusi, soglie, file di uscita."""
import datetime as dt
import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

import pandas as pd  # noqa: E402

from basewatch import live  # noqa: E402
import prezzi_live  # noqa: E402


def check(nome, ok):
    print(("✓ " if ok else "✗ ") + nome)
    if not ok:
        raise SystemExit("CHECK FALLITO: " + nome)


def serie(date, valori):
    return pd.Series(valori, index=pd.to_datetime(date), dtype=float)


UTC = dt.timezone.utc
# giovedì 19/11/2026 15:00 UTC = seduta USA aperta (10:00 NY) ed europea aperta
ADESSO = dt.datetime(2026, 11, 19, 15, 0, tzinfo=UTC)

r = live.estrai("AAPL", serie(["2026-11-18", "2026-11-19"], [200.0, 204.0]), ADESSO)
check("USA con barra di oggi: prezzo e variazione", r == {"p": 204.0, "v": 2.0})
check("USA senza barra di oggi (ultima = ieri): escluso", live.estrai("AAPL", serie(["2026-11-17", "2026-11-18"], [200.0, 204.0]), ADESSO) is None)
r = live.estrai("BP.L", serie(["2026-11-18", "2026-11-19"], [400.0, 396.0]), ADESSO)
check("Londra con barra di oggi: variazione negativa", r == {"p": 396.0, "v": -1.0})
check("una sola barra: escluso", live.estrai("AAPL", serie(["2026-11-19"], [204.0]), ADESSO) is None)
check("variazione oltre il 50%: escluso (dato sospetto)", live.estrai("AAPL", serie(["2026-11-18", "2026-11-19"], [200.0, 500.0]), ADESSO) is None)
check("prezzo non positivo: escluso", live.estrai("AAPL", serie(["2026-11-18", "2026-11-19"], [200.0, 0.0]), ADESSO) is None)
check("indice e cambio non entrano", live.esclusi_dal_live("^GSPC") and live.esclusi_dal_live("EURUSD=X") and live.esclusi_dal_live("GC=F") and not live.esclusi_dal_live("AAPL"))

# fusi: alle 23:30 UTC di giovedì Wall Street ha ancora la data di giovedì, Tokyo-like non mappato → USA; Londra è già a venerdì? (23:30 UTC = 23:30 GMT: no)
tardi = dt.datetime(2026, 11, 19, 23, 30, tzinfo=UTC)
check("a fine serata UTC il titolo USA ha ancora la data di oggi", live.data_locale("AAPL", tardi) == dt.date(2026, 11, 19))
check("Parigi alle 23:30 UTC è già venerdì (CET)", live.data_locale("MC.PA", tardi) == dt.date(2026, 11, 20))
check("estate: Londra ha UTC+1", live.data_locale("BP.L", dt.datetime(2026, 7, 1, 23, 30, tzinfo=UTC)) == dt.date(2026, 7, 2))

frames = {
    "AAPL": serie(["2026-11-18", "2026-11-19"], [200.0, 204.0]),
    "MSFT": serie(["2026-11-17", "2026-11-18"], [400.0, 402.0]),      # niente barra di oggi
    "BP.L": serie(["2026-11-18", "2026-11-19"], [400.0, 396.0]),
}
c = live.costruisci(frames, 5, ADESSO)
check("corpo: conteggi e titoli", c["richiesti"] == 5 and c["scaricati"] == 3 and c["in_seduta"] == 2 and c["fuori_seduta"] == 1 and list(c["titoli"]) == ["AAPL", "BP.L"])
check("corpo: data in UTC con offset", c["aggiornato"] == "2026-11-19T15:00:00+00:00")

# posizioni aperte (11/12/2026): ultimo prezzo disponibile anche senza barra di oggi, con la data della barra; titolo non scaricato → assente
c2 = live.costruisci(frames, 5, ADESSO, posizioni=["MSFT", "AAPL", "ZZZ"])
check("posizioni: MSFT senza barra di oggi ha comunque ultimo prezzo e data", c2["posizioni"]["MSFT"] == {"p": 402.0, "d": "2026-11-18"})
check("posizioni: AAPL con barra di oggi", c2["posizioni"]["AAPL"] == {"p": 204.0, "d": "2026-11-19"})
check("posizioni: titolo non scaricato assente, nessun errore", "ZZZ" not in c2["posizioni"] and set(c2["posizioni"]) == {"AAPL", "MSFT"})
check("posizioni: senza posizioni il campo c'è ed è vuoto; i «titoli» in seduta non cambiano", c["posizioni"] == {} and c2["titoli"] == c["titoli"])
check("posizioni: prezzo non positivo o indice → escluso", live.ultimo_prezzo("AAPL", serie(["2026-11-19"], [0.0])) is None and live.ultimo_prezzo("^GSPC", serie(["2026-11-19"], [5000.0])) is None)

from basewatch import io as bio  # noqa: E402
csv = b"ID,Ticker,Direzione,Stato\n1,ant,Long,Aperto\n2,NVDA,Long,Chiuso\n3,googl,Long,\n4,,Long,Aperto\n"
check("titoli_aperti: maiuscole, chiusi esclusi, stato vuoto = aperto, ticker vuoto saltato", bio.titoli_aperti(csv) == ["ANT", "GOOGL"])
check("titoli_aperti: file assente/vuoto/senza colonna Ticker → []", bio.titoli_aperti(None) == [] and bio.titoli_aperti(b"") == [] and bio.titoli_aperti(b"A,B\n1,2\n") == [])

# script: file scritto; < metà scaricati → codice 1 e file precedente intatto
with tempfile.TemporaryDirectory() as d:
    prezzi_live.USCITA = Path(d) / "site" / "data" / "prezzi_live.json"
    prezzi_live.universo = lambda: ["AAPL", "MSFT", "BP.L", "X1", "X2"]
    import io, contextlib
    rc = prezzi_live.main(scarica=lambda tk: dict(frames), adesso=ADESSO)
    f = json.loads(prezzi_live.USCITA.read_text())
    check("main: file scritto, codice 0", rc == 0 and f["in_seduta"] == 2 and f["titoli"]["AAPL"]["p"] == 204.0)
    prima = prezzi_live.USCITA.read_text()
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):      # l'annotazione ::error:: di GitHub non deve comparire nei test
        rc = prezzi_live.main(scarica=lambda tk: {"AAPL": frames["AAPL"]}, adesso=ADESSO)
    check("main: meno della metà scaricata → codice 1 e file precedente invariato", rc == 1 and prezzi_live.USCITA.read_text() == prima)
    check("main: nessun file temporaneo rimasto", not list(prezzi_live.USCITA.parent.glob("*.tmp")))

# universo reale (senza rete, senza OLD_REPO): include i titoli «solo live» FTSE MIB, senza duplicati e senza toccare l'universo del backtest
import os
os.environ.pop("OLD_REPO", None); os.environ.pop("OLD_REPO_TOKEN", None)
_reale = Path(prezzi_live.__file__)
import importlib; importlib.reload(prezzi_live)
u = prezzi_live.universo()
extra = [r for r in prezzi_live._righe(ROOT / "data" / "universo_live_extra.txt")]
check("universo: i 32 titoli FTSE MIB «solo live» sono nel giro", len(extra) == 32 and all(t.endswith(".MI") for t in extra) and set(extra) <= set(u))
check("universo: nessun duplicato e ordinato", u == sorted(set(u)))
check("universo: FTSEMIB.MI resta, ^STOXX50E e i futures restano fuori", "FTSEMIB.MI" in u and "^STOXX50E" not in u and "GC=F" not in u)
check("universo del backtest NON alterato (nessun .MI di universo_live_extra in universo_indici.txt)",
      not (set(extra) & set(prezzi_live._righe(ROOT / "data" / "universo_indici.txt"))))

print("OK: verifica_prezzi_live")
