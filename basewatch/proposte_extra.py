"""Proposte: titoli aggiunti dal portale, notizie e candidati grandi aziende. Nessuna stampa (repo pubblico)."""
from __future__ import annotations

import datetime as dt
import re

SIMBOLO = re.compile(r"^[A-Z0-9][A-Z0-9.\-]{0,11}$")
_EUROPA = re.compile(r"\.(AS|DE|PA|MI|CO|SW|L|MC|ST|HE|BR)$")
# parole nei titoli di stampa (in inglese) che meritano di leggere la notizia prima di comprare: non danno né tolgono punti
_RISCHIO = re.compile(r"\b(lawsuit|sued|sues|probe|investigat\w+|fraud|antitrust|recall\w*|bankrupt\w*|downgrade\w*|"
                      r"(cuts?|lowers?) (its )?(guidance|forecast|outlook)|profit warning|plunge\w*|short[- ]seller|data breach)\b", re.I)
MASSIMO_NOTIZIE = 5
CAP_MINIMA = 200e9
MASSIMO_CANDIDATI = 20
GIORNI_CANDIDATI = 30


def voce_universo(ticker: str, nome: str, settore: str | None) -> tuple[str, str, str, bool]:
    return ticker, nome or ticker, "^STOXX" if _EUROPA.search(ticker) else "^GSPC", settore == "Financial Services"


def leggi_notizie(grezze) -> list[dict]:
    """Forme vecchia e nuova di yfinance → [{titolo, fonte, data, link}], solo link http(s)."""
    out = []
    for n in grezze or []:
        c = n.get("content") or n
        link = (c.get("canonicalUrl") or c.get("clickThroughUrl") or {}).get("url") or c.get("link") or ""
        data = str(c.get("pubDate") or "")[:10]
        if not data and c.get("providerPublishTime"):
            data = dt.datetime.fromtimestamp(c["providerPublishTime"], dt.timezone.utc).date().isoformat()
        titolo = str(c.get("title") or "").strip()
        if titolo and str(link).startswith(("https://", "http://")):
            out.append({"titolo": titolo[:200], "fonte": str((c.get("provider") or {}).get("displayName") or c.get("publisher") or "")[:60],
                        "data": data, "link": str(link)[:500]})
    return out[:MASSIMO_NOTIZIE]


def notizie_yahoo(ticker: str) -> list[dict]:
    try:
        import yfinance as yf
        return leggi_notizie(yf.Ticker(ticker).news)
    except Exception:
        return []


def da_leggere(notizie: list[dict]) -> bool:
    return any(_RISCHIO.search(n["titolo"]) for n in notizie)


def _nome_base(n: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(n).lower().split(" ")[0].split(",")[0].split(".")[0])


def filtra_candidati(quotazioni: list[dict], universo: list) -> list[dict]:
    """Aziende sopra CAP_MINIMA non già seguite (confronto su ticker e prima parola del nome, per non ripetere ADR e doppie classi)."""
    noti = {u[0] for u in universo} | {_nome_base(u[1]) for u in universo}
    out = []
    for q in quotazioni:
        t, nome, cap = str(q.get("symbol") or ""), str(q.get("longName") or q.get("shortName") or ""), q.get("marketCap") or 0
        base = _nome_base(nome)
        if not SIMBOLO.match(t) or t in noti or not base or base in noti or cap < CAP_MINIMA:
            continue
        noti.add(base)
        out.append({"ticker": t, "nome": nome[:80], "capitalizzazione": round(cap / 1e9)})
    return out[:MASSIMO_CANDIDATI]


def quotazioni_grandi() -> list[dict]:
    """Le società più grandi quotate a New York e Nasdaq (ADR compresi), dallo screener di Yahoo."""
    import yfinance as yf
    q = yf.EquityQuery("and", [yf.EquityQuery("gt", ["intradaymarketcap", CAP_MINIMA]),
                               yf.EquityQuery("is-in", ["exchange", "NMS", "NYQ"])])
    return (yf.screen(q, sortField="intradaymarketcap", sortAsc=False, size=100) or {}).get("quotes") or []
