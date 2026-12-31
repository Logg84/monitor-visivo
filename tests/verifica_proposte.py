"""Verifica su dati SINTETICI (nessuna rete) delle proposte core: punteggio, zone, scrittura e log senza nomi."""
import contextlib
import datetime as dt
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
from basewatch import proposte_segnali as ps  # noqa: E402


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
nq = pc.analizza(giu.tail(200), piatto, BUONI)
check("neo quotata: scheda senza tranche, mai proposta", nq["stato"] == "nuova quotazione" and nq["livelli"] == [] and nq["criteri"]["sconto"] is None)
check("troppo nuova: nessuna scheda", pc.analizza(giu.tail(10), piatto, BUONI) is None)
t = pc.analizza(giu, piatto, BUONI, trimestrale=pd.Timestamp("2026-01-10").date(), oggi=pd.Timestamp("2026-01-05").date())
check("avviso trimestrale vicina", any("trimestrale il 10/01" in x for x in t["avvisi"]))
check("banca: solo ROE e margine netto", pc.punto_conti({"returnOnEquity": 0.12, "profitMargins": 0.3}, True) is True)
tante = {f"T{i}": {"stato": "proposta", "punti": 6 - i % 2, "zona": 1, "calo": 10.0 + i} for i in range(6)}
check("al massimo MAX_PROPOSTE proposte", sum(x["stato"] == "proposta" for x in pc.scegli(tante).values()) == min(pc.MAX_PROPOSTE, len(tante)))
pari = {f"T{k}": {"stato": "proposta", "punti": 5, "rr": 2.0, "avviso_del": f"2027-01-0{k}"} for k in range(1, 8)}
scelte = sorted(t for t, x in ps.scegli(pari).items() if x["stato"] == "proposta")
check("breve a parità: avviso più recente, non ordine alfabetico", scelte == ["T3", "T4", "T5", "T6", "T7"])

db = sqlite3.connect(":memory:")


def q(sql, params=None):
    cur = db.execute(sql, params or [])
    righe = [dict(zip([d[0] for d in cur.description], r)) for r in cur.fetchall()] if cur.description else []
    return {"result": [{"results": righe}]}


db.execute("CREATE TABLE allert (creato TEXT, tipo TEXT, ticker TEXT, testo TEXT)")
ora = dt.datetime.now(dt.timezone.utc)
for tk, testo in (("ZZZA", "🚨 CANDELONA PER ZZZA 🚨"), ("ZZZB", "▪️ Stato Segnale: 🟢 5/6"), ("ZZZC", "▪️ Stato Segnale: 🟡 4/6 +")):
    db.execute("INSERT INTO allert VALUES (?,?,?,?)", [(ora - dt.timedelta(days=1)).strftime("%Y-%m-%dT21:30:00.000Z"), "segnale", tk, testo])


def prezzi(tickers):
    print("1 Failed download: ['MSFT']")   # imita yfinance: non deve arrivare nei log
    return {x: (piatto if x in pc.INDICI else giu) for x in tickers}


NOTIZIE = lambda t: [{"titolo": "Regulator opens probe", "fonte": "x", "data": "2027-01-04", "link": "https://x.it/a"}]
QUOTAZIONI = lambda: [{"symbol": "ZZBIG", "longName": "Zeta Big Corp", "marketCap": 500e9},
                      {"symbol": "GOOG", "longName": "Alphabet Inc.", "marketCap": 3e12},
                      {"symbol": "ZZPIC", "longName": "Piccola", "marketCap": 1e9}]
db.execute("CREATE TABLE proposte_universo (ticker TEXT PRIMARY KEY, aggiunto TEXT)")
db.execute("INSERT INTO proposte_universo VALUES ('ZZNEW', 'x')")
log = io.StringIO()
with contextlib.redirect_stdout(log), contextlib.redirect_stderr(log):
    cod = proposte.main({}, q, prezzi, lambda x: dict(BUONI), lambda x, o: None, NOTIZIE, QUOTAZIONI)
log = log.getvalue()
check("giro completo riuscito", cod == 0)
n, p = db.execute("SELECT COUNT(*), SUM(stato='proposta') FROM proposte WHERE livello='core'").fetchone()
check("una riga per titolo, proposte nel limite", n == len(pc.UNIVERSO) + 1 and p == pc.MAX_PROPOSTE)
check("log senza ticker né nomi", not any(u[1] in log or u[0] + "'" in log or f" {u[0]} " in log for u in pc.UNIVERSO)
      and "Failed download" not in log and "150" not in log)
check("Telegram mai senza PROPOSTE_CHAT_ID", proposte.invia("x", {"TELEGRAM_BOT_TOKEN": "t", "TELEGRAM_CHAT_ID": "1"}) is None)
check("messaggio con nessuna proposta", "Nessuna proposta" in proposte.messaggio({}, "2026-01-05"))
with contextlib.redirect_stdout(io.StringIO()):
    cod = proposte.main({}, q, lambda x: {}, lambda x: {}, lambda x, o: None, NOTIZIE, QUOTAZIONI)
check("Yahoo giù: esce con errore e non cancella il giro precedente", cod == 1
      and db.execute("SELECT COUNT(*) FROM proposte WHERE livello='core'").fetchone()[0] == n)
check("extra è JSON valido", json.loads(db.execute("SELECT extra FROM proposte LIMIT 1").fetchone()[0])["punti"] >= 0)

br, me = ps.per_livello([dict(zip(("creato", "ticker", "testo"), r)) for r in db.execute("SELECT creato, ticker, testo FROM allert")], ora)
check("breve: candelona e verde 5/6; medio: reversal da 4/6", sorted(br) == ["ZZZA", "ZZZB"] and sorted(me) == ["ZZZB", "ZZZC"])
livelli = dict(db.execute("SELECT livello, COUNT(*) FROM proposte GROUP BY livello").fetchall())
check("medio scritto in D1, nei log nessun titolo degli avvisi", livelli.get("medio") == 2 and "ZZZ" not in log)
check("grafici salvati", db.execute("SELECT COUNT(*) FROM proposte_serie").fetchone()[0] >= len(pc.UNIVERSO))
av = {"ticker": "X", "punti": 5, "verde": True, "creato": dt.datetime(2023, 6, 1, 21, 30, tzinfo=dt.timezone.utc)}
d = barre(np.linspace(100, 130, 200))
d.index = pd.bdate_range(end="2023-06-01", periods=200)
s = ps.breve(av, d, {})
check("breve: stop sotto, obiettivo a 2 volte il rischio", s["stop"] < s["entrata"] < s["obiettivo"]
      and abs((s["obiettivo"] - s["entrata"]) - 2 * (s["entrata"] - s["stop"])) < 0.05)
crollo = pd.concat([d, pd.DataFrame({"Open": [50.0], "High": [51.0], "Low": [49.0], "Close": [50.0], "Volume": [1.0]}, index=[pd.Timestamp("2023-06-02")])])
check("breve già a stop: tolta", ps.breve(av, crollo, {}) is None)
def dopo(n):
    i = pd.bdate_range("2023-06-02", periods=n)
    x = float(d["Close"].iloc[-1])
    return pd.concat([d, pd.DataFrame({"Open": x, "High": x + 0.1, "Low": x - 0.1, "Close": x, "Volume": 1.0}, index=i)])


s7 = ps.breve(av, dopo(7), {})
check("breve oltre 5 sedute: resta, con nota", s7 and s7["sedute"] == 7 and any("oltre le 5" in x for x in s7["avvisi"]))
check("breve a 10 sedute: tolta", ps.breve(av, dopo(10), {}) is None)

from basewatch import proposte_extra as px  # noqa: E402
i = pd.bdate_range("2022-01-03", periods=300)
c = np.linspace(100, 130, 300)
c[-60] = 200.0   # massimo vecchio e lontano: obiettivo alto
su = pd.DataFrame({"Open": c, "High": c * 1.01, "Low": c * 0.99, "Close": c, "Volume": 1.0}, index=i)
oggi = i[-1].date() + dt.timedelta(days=1)
avm = {"ticker": "X", "punti": 4, "verde": False, "creato": ora}
giu_w = su.copy()
giu_w.iloc[-10:, giu_w.columns.get_loc("Close")] = np.linspace(130, 120, 10)
giu_w["Low"], giu_w["High"] = giu_w["Close"] * 0.99, su["High"]   # minimi coerenti con le chiusure: entrata sopra lo stop
m1 = ps.medio(avm, giu_w, dict(BUONI), oggi)
check("medio: settimana non confermata è solo una nota", m1["stato"] == "proposta" and "manca la conferma settimanale" in m1["avvisi"])
m2 = ps.medio(avm, su, {}, oggi)
check("medio: senza conti resta da confermare", m2["stato"] == "da confermare")
check("distanza dal massimo storico", abs(m2["dal_ath"] - (1 - 130 / 202) * 100) < 0.1)
check("candidati: solo grandi e non già seguiti", db.execute("SELECT ticker FROM proposte_candidati").fetchall() == [("ZZBIG",)])
x = json.loads(db.execute("SELECT extra FROM proposte WHERE livello='core' AND ticker='ZZNEW'").fetchone()[0])
check("titolo aggiunto dal portale calcolato, con notizie e avviso", x["notizie"] and any("notizie da leggere" in a for a in x["avvisi"]) and "ZZNEW" not in log)
nuovo = {"content": {"title": "T", "pubDate": "2027-01-04T10:00:00Z", "provider": {"displayName": "P"}, "canonicalUrl": {"url": "https://a.it"}}}
check("notizie: due formati, link non http scartati", len(px.leggi_notizie([nuovo, {"title": "V", "link": "https://b.it", "providerPublishTime": 1800000000},
                                                                           {"title": "J", "link": "javascript:alert(1)"}])) == 2)
