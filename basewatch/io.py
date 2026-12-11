"""basewatch/io.py — candidati dal vecchio portale, prezzi, Telegram, grafici."""
from __future__ import annotations

import base64
import io
import json
import os
import time

import pandas as pd
import requests


def candidati_dal_vecchio_portale(repo: str, token: str, path: str = "data/watchlist.json") -> list[str]:
    """Ticker della watchlist del vecchio portale (già filtrati: discesa,
    fondamentali, zona POC/VWAP). Lettura via API GitHub con token read-only."""
    r = requests.get(f"https://api.github.com/repos/{repo}/contents/{path}",
                     headers={"Authorization": f"Bearer {token}",
                              "Accept": "application/vnd.github+json"}, timeout=30)
    r.raise_for_status()
    d = json.loads(base64.b64decode(r.json()["content"]))
    out = [str(e["ticker"]).strip().upper() for e in d.get("entries", []) if e.get("ticker")]
    return sorted(dict.fromkeys(out))


def _file_privato(repo: str, token: str, path: str) -> bytes | None:
    """Contenuto di un file del repo privato (API GitHub, token read-only); None se il file non esiste (404)."""
    r = requests.get(f"https://api.github.com/repos/{repo}/contents/{path}",
                     headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"}, timeout=30)
    if r.status_code == 404:
        return None
    r.raise_for_status()
    return base64.b64decode(r.json()["content"])


def titoli_aperti(csv_bytes: bytes | None) -> list[str]:
    """Ticker con Stato «Aperto» (o stato vuoto) in un CSV di portafoglio (colonne Ticker, Stato). File vuoto/illeggibile → []."""
    if not csv_bytes:
        return []
    try:
        df = pd.read_csv(io.BytesIO(csv_bytes), dtype=str).fillna("")
    except Exception:
        return []
    if "Ticker" not in df.columns:
        return []
    stato = df["Stato"].str.strip() if "Stato" in df.columns else pd.Series([""] * len(df), index=df.index)
    aperti = df[stato.str.lower() != "chiuso"]
    return sorted({t.strip().upper() for t in aperti["Ticker"] if t.strip()})


def posizioni_aperte_dal_privato(repo: str, token: str) -> list[str]:
    """Ticker delle posizioni APERTE nel portafoglio CONDIVISO (data/portafoglio_condiviso.csv, visibile a tutti gli utenti).
    Serve a far comparire un prezzo anche per i titoli fuori dall'universo di screening (es. ANT).
    ATTENZIONE: il risultato finisce in site/data/prezzi_live.json, un file PUBBLICO: i portafogli personali
    (data/portafoglio.csv, data/users/*/portafoglio.csv) NON vanno letti qui, altrimenti le posizioni private diventerebbero pubbliche."""
    try:
        return titoli_aperti(_file_privato(repo, token, "data/portafoglio_condiviso.csv"))
    except Exception as e:
        print(f"⚠️ portafoglio condiviso non letto ({type(e).__name__})")
        return []


def _colonne_titolo(raw: pd.DataFrame, t: str) -> pd.DataFrame:
    """Colonne OHLC di UN titolo dal risultato di yf.download, in qualunque forma: colonne a più livelli con il ticker in alto
    (lotto di più titoli, group_by="ticker") o in basso, oppure colonne piatte (un solo titolo). 28/11/2026: prima un lotto di UN solo
    titolo veniva letto come piatto anche quando yfinance restituiva i due livelli → KeyError → titolo scartato in silenzio."""
    if isinstance(raw.columns, pd.MultiIndex):
        if t in raw.columns.get_level_values(0):
            return raw[t]
        if t in raw.columns.get_level_values(1):
            return raw.xs(t, axis=1, level=1)
    return raw


def scarica_giornalieri(tickers: list[str], anni: int = 20, blocco: int = 60) -> dict[str, pd.DataFrame]:
    """{ticker: DataFrame OHLC giornaliero rettificato}. Un titolo che fallisce
    viene saltato (non ferma gli altri)."""
    import yfinance as yf
    out: dict[str, pd.DataFrame] = {}
    for i in range(0, len(tickers), blocco):
        lotto = tickers[i:i + blocco]
        try:
            raw = yf.download(lotto, period=f"{anni}y", interval="1d", auto_adjust=True,
                              group_by="ticker", threads=True, progress=False)
        except Exception as e:
            print(f"⚠️ blocco {i}-{i + blocco} non scaricato: {type(e).__name__}: {e}")
            continue
        for t in lotto:
            try:
                df = _colonne_titolo(raw, t)
                df = df[["Open", "High", "Low", "Close"]].dropna(how="all")
                if len(df) > 100:
                    df.index = pd.to_datetime(df.index).tz_localize(None)
                    out[t] = df
            except Exception:
                continue
        time.sleep(1)
    return out


# Iscritti del portale (data/utenti_portale.json del repo privato): ricevono le stesse basi (uscite e retest) di Marco.
# Chat ID e indirizzi restano solo in memoria nel runner: il repo è pubblico, quindi MAI stampati nei log né scritti su file.
ISCRITTI: dict[str, list[str]] = {"chat": [], "email": []}


def iscritti_dal_privato(repo: str, token: str, path: str = "data/utenti_portale.json") -> dict[str, list[str]]:
    """{"chat": [...], "email": [...]} degli utenti attivi con canale Telegram/email valido. Mai eccezioni: in caso di errore
    liste vuote (le basi continuano ad andare ai secret come prima)."""
    import re
    out: dict[str, list[str]] = {"chat": [], "email": []}
    try:
        r = requests.get(f"https://api.github.com/repos/{repo}/contents/{path}",
                         headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"}, timeout=30)
        r.raise_for_status()
        doc = json.loads(base64.b64decode(r.json()["content"]))
        for u in doc.get("utenti", []):
            canale = str(u.get("canale") or "telegram").strip().lower()
            chat, mail = str(u.get("telegram_chat_id") or "").strip(), str(u.get("email_alert") or "").strip()
            if canale in ("telegram", "entrambi") and re.fullmatch(r"\d{5,16}", chat):
                out["chat"].append(chat)
            if canale in ("email", "entrambi") and re.fullmatch(r"[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+", mail):
                out["email"].append(mail)
        out = {k: list(dict.fromkeys(v)) for k, v in out.items()}
    except Exception as e:
        print(f"⚠️ iscritti non letti ({type(e).__name__}): basi solo ai destinatari dei secret")
        return {"chat": [], "email": []}
    return out


def registra_iscritti(iscritti: dict[str, list[str]]) -> None:
    ISCRITTI["chat"], ISCRITTI["email"] = list(iscritti.get("chat", [])), list(iscritti.get("email", []))


DIDASCALIA_MAX = 1024        # limite di Telegram per la didascalia di una foto


PAUSE_RETRY = (2, 6)         # secondi tra i tentativi su errori temporanei (rete, 429, 5xx); 3 tentativi in tutto
RETRY_AFTER_MAX = 20         # tetto all'attesa chiesta da Telegram con un 429


def _post_telegram(url: str, **kw):
    """POST con tentativi su errori TEMPORANEI (eccezioni di rete, 429, 5xx). Ritorna (risposta | None, temporaneo):
    `temporaneo` = l'ultimo errore poteva passare da solo (si riprova al giro dopo); un 4xx (chat inesistente, bot bloccato) è definitivo."""
    ultimo, temp = None, False
    for i in range(len(PAUSE_RETRY) + 1):
        try:
            ultimo = requests.post(url, **kw)
            codice = getattr(ultimo, "status_code", 0) or 0
            if ultimo.ok:
                return ultimo, False
            temp = codice == 429 or codice >= 500
            attesa = PAUSE_RETRY[i] if i < len(PAUSE_RETRY) else 0
            if codice == 429:
                try:
                    attesa = max(attesa, min(RETRY_AFTER_MAX, int(ultimo.json().get("parameters", {}).get("retry_after", 0))))
                except Exception:
                    pass
        except Exception as e:
            ultimo, temp = None, True
            attesa = PAUSE_RETRY[i] if i < len(PAUSE_RETRY) else 0
            print(f"⚠️ Telegram: {type(e).__name__}")
        if not temp or i >= len(PAUSE_RETRY):
            break
        time.sleep(attesa)
    return ultimo, temp


def invia_telegram_esito(testo: str, foto: bytes | None = None, a: str = "tutti") -> dict:
    """Invia a ogni chat e dice COME è andata: {"principali": bool, "iscritti": bool}.
    principali = tutte le chat dei secret hanno ricevuto il messaggio; iscritti = nessun errore TEMPORANEO sugli iscritti
    (un iscritto che ha bloccato il bot è un errore definitivo e non conta). `a`: "tutti", "principali" o "iscritti"
    (serve a ritentare senza mandare due volte la stessa cosa a chi l'ha già ricevuta). Un errore su una chat non ferma le altre."""
    token, chat = os.environ.get("TELEGRAM_BOT_TOKEN"), os.environ.get("TELEGRAM_CHAT_ID")
    if not token or not chat:
        return {"principali": False, "iscritti": False}
    base = f"https://api.telegram.org/bot{token}"
    principali = [c.strip() for c in chat.split(",") if c.strip()]
    esito = {"principali": True, "iscritti": True}
    destinatari = []
    if a in ("tutti", "principali"):
        destinatari += [(c, False) for c in principali]
    if a in ("tutti", "iscritti"):
        destinatari += [(c, True) for c in ISCRITTI["chat"] if c not in principali]
    for chat_id, es_iscritto in destinatari:
        consegnato, temporaneo = False, False
        if foto:
            lunga = len(testo) > DIDASCALIA_MAX
            dati = {"chat_id": chat_id} if lunga else {"chat_id": chat_id, "caption": testo}
            r, temporaneo = _post_telegram(f"{base}/sendPhoto", data=dati, files={"photo": ("grafico.png", foto, "image/png")}, timeout=30)
            if r is not None and r.ok and not lunga:
                continue                           # foto + didascalia consegnate
            if r is not None and not r.ok:
                print(f"⚠️ Telegram foto {r.status_code}: {r.text[:200]}: ripiego sul solo testo")
        r, temporaneo = _post_telegram(f"{base}/sendMessage", json={"chat_id": chat_id, "text": testo, "disable_web_page_preview": True}, timeout=15)
        consegnato = r is not None and r.ok
        if not consegnato:
            codice = getattr(r, "status_code", "rete")
            print(f"⚠️ Telegram {'(iscritto) ' if es_iscritto else ''}{codice}" + ("" if es_iscritto or r is None else f": {r.text[:200]}"))
            if es_iscritto:
                if temporaneo:
                    esito["iscritti"] = False
            else:
                esito["principali"] = False
    return esito


def invia_telegram(testo: str, foto: bytes | None = None) -> bool:
    """Invia il messaggio a ogni chat. Con `foto` (PNG) manda un'immagine con il testo come didascalia; se la foto non parte
    (o la didascalia supera 1024 caratteri) l'alert arriva comunque come messaggio di testo: mai un avviso perso per il grafico.
    True = consegnato a tutte le chat dei secret."""
    return invia_telegram_esito(testo, foto)["principali"]


def serie_grafico(df: pd.DataFrame, n: int) -> list[dict]:
    """Ultime n barre in formato per il grafico del sito."""
    d = df.tail(n)
    return [{"t": str(i)[:10], "o": round(float(r.Open), 4), "h": round(float(r.High), 4),
             "l": round(float(r.Low), 4), "c": round(float(r.Close), 4)}
            for i, r in d.iterrows()]


def nome_file(ticker: str) -> str:
    """Nome file sicuro per un ticker (stesso schema usato da site/app.js)."""
    return "".join(ch if ch.isalnum() or ch in "-_." else "_" for ch in ticker)


CHIAVI_FOND = ["longName", "sector", "industry", "currency", "financialCurrency", "ebitda", "marketCap", "trailingPE", "forwardPE",
               "priceToBook", "enterpriseToEbitda", "profitMargins", "operatingMargins", "grossMargins",
               "returnOnEquity", "returnOnAssets", "revenueGrowth", "earningsGrowth", "debtToEquity",
               "currentRatio", "quickRatio", "totalDebt", "totalCash", "freeCashflow", "operatingCashflow",
               "dividendYield", "payoutRatio", "beta", "fiftyTwoWeekHigh", "fiftyTwoWeekLow",
               "targetMeanPrice", "recommendationKey", "numberOfAnalystOpinions",
               # Profilo (cosa fa l'emittente): azienda o ETF/fondo, solo da Yahoo Finance
               "quoteType", "country", "category", "fundFamily", "totalAssets", "longBusinessSummary"]
SINTESI_MAX = 1000     # caratteri della descrizione tenuti (token del motore AI limitati)


def fondamentali(ticker: str) -> dict:
    """Dati fondamentali essenziali da Yahoo Finance (info + bilancio annuale).
    Ritorna {} se non disponibili: l'AI lo dichiara e non inventa."""
    import yfinance as yf
    out: dict = {}
    try:
        tk = yf.Ticker(ticker)
        info = tk.info or {}
        for k in CHIAVI_FOND:
            v = info.get(k)
            if v is not None and v == v:          # esclude None e NaN
                out[k] = round(v, 4) if isinstance(v, float) else v
        if isinstance(out.get("longBusinessSummary"), str):
            t = " ".join(out["longBusinessSummary"].split())
            out["longBusinessSummary"] = t if len(t) <= SINTESI_MAX else t[:SINTESI_MAX].rsplit(" ", 1)[0] + "…"
        if out.get("totalDebt") is not None and out.get("totalCash") is not None:
            out["debito_netto"] = round(out["totalDebt"] - out["totalCash"], 0)
            if out.get("ebitda"):
                out["debito_netto_su_ebitda"] = round(out["debito_netto"] / out["ebitda"], 2)
        fin = tk.financials
        righe = {}
        for nome, chiave in (("Total Revenue", "ricavi"), ("Operating Income", "utile_operativo"),
                             ("Net Income", "utile_netto")):
            if fin is not None and nome in fin.index:
                righe[chiave] = {str(c)[:4]: float(v) for c, v in fin.loc[nome].items() if v == v}
        if righe:
            out["bilancio_annuale"] = righe
    except Exception as e:
        print(f"⚠️ fondamentali {ticker}: {type(e).__name__}: {e}")
    return out


def invia_email(oggetto: str, testo: str) -> bool:
    """Email via SMTP (Gmail con password per app). Secrets: SMTP_USER, SMTP_PASSWORD,
    EMAIL_TO (indirizzi separati da virgola); opzionali SMTP_HOST, SMTP_PORT.
    Mai eccezioni: False se non configurata o se l'invio fallisce."""
    import smtplib
    import ssl
    from email.message import EmailMessage
    # Spazi, a capo e spazi non separabili incollati insieme al secret fanno cadere la connessione: si tolgono.
    user = "".join(os.environ.get("SMTP_USER", "").split())
    pw = "".join(os.environ.get("SMTP_PASSWORD", "").split())       # le password per app Google non hanno spazi
    dest = ["".join(x.split()) for x in os.environ.get("EMAIL_TO", "").split(",") if x.strip()]
    extra = [e for e in ISCRITTI["email"] if e not in dest]       # iscritti: un messaggio a testa (indirizzi non visibili)
    if not (user and pw and (dest or extra)):
        return False
    fase = "connessione"
    try:
        with smtplib.SMTP(os.environ.get("SMTP_HOST", "smtp.gmail.com"),
                          int(os.environ.get("SMTP_PORT", "587")), timeout=30) as srv:
            fase = "STARTTLS"
            srv.starttls(context=ssl.create_default_context())
            fase = "login"
            srv.login(user, pw)
            fase = "invio"
            if dest:
                msg = EmailMessage()
                msg["Subject"], msg["From"], msg["To"] = oggetto, user, ", ".join(dest)
                msg.set_content(testo)
                srv.send_message(msg)
            for d in extra:
                try:
                    m2 = EmailMessage()
                    m2["Subject"], m2["From"], m2["To"] = oggetto, user, d
                    m2.set_content(testo)
                    srv.send_message(m2)
                except Exception as e:
                    print(f"⚠️ Email a un iscritto: {type(e).__name__}")
        return True
    except Exception as e:
        print(f"⚠️ Email (fase: {fase}): {type(e).__name__}: {e}")
        return False


def diagnostica_telegram() -> None:
    """Stampa (senza mostrare il token) cosa vede Telegram: bot, forma e tipo di ogni chat."""
    token, chat = os.environ.get("TELEGRAM_BOT_TOKEN", ""), os.environ.get("TELEGRAM_CHAT_ID", "")
    print(f"Token presente: {bool(token.strip())} (lunghezza {len(token.strip())}); chat configurate: "
          f"{[c.strip() for c in chat.split(',') if c.strip()] if chat else 'nessuna'}")
    if not token.strip():
        return
    try:
        r = requests.get(f"https://api.telegram.org/bot{token.strip()}/getMe", timeout=15)
        print("getMe:", r.status_code, (r.json().get("result") or {}).get("username", r.text[:150]))
        for c in [x.strip() for x in chat.split(",") if x.strip()]:
            g = requests.get(f"https://api.telegram.org/bot{token.strip()}/getChat", params={"chat_id": c}, timeout=15)
            j = g.json()
            res = j.get("result") or {}
            print(f"getChat {c!r}: {g.status_code} tipo={res.get('type')} titolo={res.get('title')!r} "
                  f"{'' if g.ok else j.get('description')}")
            if g.ok and res.get("type") in ("channel", "supergroup", "group"):
                m = requests.get(f"https://api.telegram.org/bot{token.strip()}/getChatMember",
                                 params={"chat_id": c, "user_id": (r.json().get("result") or {}).get("id")}, timeout=15)
                print("   stato del bot nella chat:", (m.json().get("result") or {}).get("status", m.text[:150]))
    except Exception as e:
        print(f"⚠️ diagnostica Telegram: {type(e).__name__}: {e}")
