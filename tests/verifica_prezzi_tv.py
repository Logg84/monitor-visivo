"""Verifica (dati SINTETICI, nessuna rete) del giro serale «chiusure TradingView»: serie → ultima chiusura, scrittura in D1, tolleranza agli errori."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pandas as pd  # noqa: E402

from basewatch import prezzi_tv  # noqa: E402


def check(nome, ok):
    print(("✓ " if ok else "✗ ") + nome)
    if not ok:
        raise SystemExit("CHECK FALLITO: " + nome)


s = pd.Series([10.0, 11.5, 12.25], index=pd.to_datetime(["2026-12-02", "2026-12-03", "2026-12-04"]))
ch = prezzi_tv.chiusure({"AAA": s, "VUOTO": pd.Series([], dtype=float), "ZERO": pd.Series([0.0], index=pd.to_datetime(["2026-12-04"]))})
check("ultima chiusura e data", ch == {"AAA": (12.25, "2026-12-04")})

chiamate = []
def q(sql, params=None):
    chiamate.append((sql, params))
    if sql.startswith("SELECT"):
        return {"result": [{"results": [{"ticker": "AAA"}, {"ticker": "BBB"}, {"ticker": "AAA"}]}]}
    return {}
check("esce con 0 e scrive solo i titoli con dato", prezzi_tv.main(q=q, scarica_fn=lambda t: {"AAA": s}) == 0
      and [c for c in chiamate if c[0].startswith("UPDATE")] == [("UPDATE tv_livelli SET chiusura=?, data_chiusura=? WHERE ticker=?", [12.25, "2026-12-04", "AAA"])])
check("scarica_fn riceve i ticker senza doppioni", (lambda r: r)(prezzi_tv.main(q=q, scarica_fn=lambda t: (_ for _ in ()).throw(AssertionError) if t != ["AAA", "BBB"] else {})) == 0)

def q_senza_tabella(sql, params=None):
    raise RuntimeError("no such table: tv_livelli")
check("tabella assente: non blocca", prezzi_tv.main(q=q_senza_tabella, scarica_fn=lambda t: {}) == 0)
check("Yahoo che fallisce: non blocca", prezzi_tv.main(q=q, scarica_fn=lambda t: (_ for _ in ()).throw(RuntimeError("giù"))) == 0)
check("senza secret: salta", prezzi_tv.main(env={}) == 0)
print("TUTTO OK")
