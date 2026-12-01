"""Verifica (nessuna rete) degli iscritti agli alert delle basi: lettura dal repo privato, Telegram ed email."""
import base64
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from basewatch import io as bio  # noqa: E402


def check(n, ok):
    print(("✓ " if ok else "✗ ") + n)
    if not ok:
        raise SystemExit("CHECK FALLITO: " + n)


DOC = {"utenti": [
    {"uid": "anna", "canale": "telegram", "telegram_chat_id": "111222333"},
    {"uid": "bruno", "canale": "email", "email_alert": "bruno@example.org"},
    {"uid": "carla", "canale": "entrambi", "telegram_chat_id": "444555666", "email_alert": "carla@example.org"},
    {"uid": "dario", "canale": "nessuno", "telegram_chat_id": "777888999"},
    {"uid": "gina", "canale": "email", "email_alert": "non-valida"},
    {"uid": "anna2", "canale": "telegram", "telegram_chat_id": "111222333"}]}


class R:
    def __init__(self, ok=True): self.ok = ok
    def raise_for_status(self):
        if not self.ok: raise RuntimeError("404")
    def json(self): return {"content": base64.b64encode(json.dumps(DOC).encode()).decode()}


bio.requests.get = lambda *a, **k: R()
i = bio.iscritti_dal_privato("o/r", "t")
check("chat: solo telegram/entrambi validi, senza doppioni", i["chat"] == ["111222333", "444555666"])
check("email: solo email/entrambi validi", i["email"] == ["bruno@example.org", "carla@example.org"])
bio.requests.get = lambda *a, **k: R(False)
check("errore di lettura: liste vuote, nessuna eccezione", bio.iscritti_dal_privato("o/r", "t") == {"chat": [], "email": []})

posts = []
class P:
    ok = True; status_code = 200; text = ""
bio.requests.post = lambda url, **k: posts.append((url, (k.get("json") or k.get("data"))["chat_id"])) or P()
os.environ.update({"TELEGRAM_BOT_TOKEN": "T", "TELEGRAM_CHAT_ID": "-100GLOB, 111222333"})
bio.registra_iscritti(i)
check("telegram: secret + iscritti, nessun doppione", bio.invia_telegram("x") is True and [c for _, c in posts] == ["-100GLOB", "111222333", "444555666"])
class Ko(P): ok = False; status_code = 403
posts.clear()
bio.requests.post = lambda url, **k: posts.append(k["json"]["chat_id"]) or (Ko() if k["json"]["chat_id"] == "444555666" else P())
check("un iscritto che ha bloccato il bot non fa fallire l'invio", bio.invia_telegram("x") is True and len(posts) == 3)

import smtplib  # noqa: E402
inviati = []
class S:
    def __init__(self, *a, **k): pass
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def starttls(self, **k): pass
    def login(self, u, p): pass
    def send_message(self, m): inviati.append(m["To"])
smtplib.SMTP = S
os.environ.update({"SMTP_USER": "u@e.org", "SMTP_PASSWORD": "p", "EMAIL_TO": "marco@example.org, bruno@example.org"})
check("email: secret in un messaggio, iscritti nuovi uno a testa", bio.invia_email("o", "t") is True
      and inviati == ["marco@example.org, bruno@example.org", "carla@example.org"])
bio.registra_iscritti({"chat": [], "email": []}); inviati.clear()
check("senza iscritti: comportamento di prima", bio.invia_email("o", "t") is True and inviati == ["marco@example.org, bruno@example.org"])
print("TUTTI I CHECK PASSATI (iscritti)")
