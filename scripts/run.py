"""Giro giornaliero: candidati → prezzi → stato basi → alert di uscita → file per il sito."""
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import pandas as pd  # noqa: E402

from basewatch import alert, allert_archivio as aa, detect, engine, fond, grafico_alert as gf, io as bio, pendenti as pend, retest as rt  # noqa: E402

DATA = ROOT / "data"
BARRE_GRAFICO = {"1W": 365, "1D": 780}   # ~7 anni di settimanali, ~3 di giornalieri
SITO = ROOT / "site" / "data"      # servito da Cloudflare Pages


def main() -> int:
    if os.environ.get("TEST_TELEGRAM") == "true":   # prova di invio: Actions → Run workflow → test_telegram
        bio.diagnostica_telegram()
        prova = alert.leggi_punteggi(["SMCI", "ARE", "ALB"])        # prova della lettura dei punteggi da D1
        print(f"Punteggi da D1: {len(prova)}/3 letti" + (f" (es. {next(iter(prova.items()))})" if prova else " (secret CF_* mancanti o database non raggiungibile)"))
        testo_prova = ("🧪 PROVA (non è un avviso reale): se lo leggi gli alert Telegram funzionano.\n"
                       + alert.riga_punteggio(prova.get("SMCI"), pd.Timestamp.now(tz="UTC").date()))
        foto_prova = None
        try:      # esempio di grafico e link come negli avvisi veri, su SMCI (range d'esempio = ultime 60 barre chiuse)
            ok_g = detect.barre_chiuse_giornaliere(bio.scarica_giornalieri(["SMCI"], anni=3)["SMCI"], pd.Timestamp.now(tz="UTC"))
            fin = ok_g["Close"].iloc[-60:-1]
            esempio = {"ticker": "SMCI", "tf": "1D", "tipo": "uscita_sopra", "top": round(float(fin.max()), 2), "bottom": round(float(fin.min()), 2),
                       "chiusura": round(float(ok_g["Close"].iloc[-1]), 2), "data": str(ok_g.index[-1])[:10], "inizio": str(fin.index[0])[:10]}
            foto_prova = gf.grafico_png(esempio, ok_g)
            testo_prova += "\n📈 Grafico su TradingView: " + gf.url_tv("SMCI", gf.carica_mappa_us())
            print(f"Grafico di prova: {'creato' if foto_prova else 'NON creato'}")
        except Exception as x:
            print(f"⚠️ grafico di prova non creato: {type(x).__name__}: {x}")
        ok = bio.invia_telegram(testo_prova, foto_prova)
        print(f"Telegram di prova: {'inviato' if ok else 'NON inviato (controlla i secret TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID e che il bot sia amministratore del canale)'}")
        return 0 if ok else 1
    if os.environ.get("TEST_EMAIL") == "true":      # prova di invio da Actions → Run workflow → test_email
        ok = bio.invia_email("Basewatch: email di prova", "Se leggi questo messaggio le email di basewatch funzionano.\n"
                             + os.environ.get("SITO_URL", ""))
        print(f"Email di prova: {'inviata' if ok else 'NON inviata (controlla i secret SMTP_USER, SMTP_PASSWORD, EMAIL_TO)'}")
        return 0 if ok else 1
    adesso = pd.Timestamp.now(tz="UTC")
    oggi = adesso.date()
    repo, token = os.environ.get("OLD_REPO"), os.environ.get("OLD_REPO_TOKEN")
    if not repo or not token:
        print("::error::Mancano OLD_REPO / OLD_REPO_TOKEN (secrets del repo)")
        return 1
    tickers = bio.candidati_dal_vecchio_portale(repo, token)
    isc = bio.iscritti_dal_privato(repo, token)       # iscritti al portale: ricevono anche le basi (uscite e retest)
    bio.registra_iscritti(isc)
    print(f"Iscritti agli alert: {len(isc['chat'])} su Telegram, {len(isc['email'])} per email")
    silenziosi = set()
    print(f"Candidati dal vecchio portale: {len(tickers)}")
    # Titoli extra a mano (una riga per ticker, # per i commenti): servono per
    # provare casi che il vecchio portale non ha in watchlist.
    extra_file = ROOT / "tickers_extra.txt"
    if extra_file.exists():
        righe = extra_file.read_text().splitlines()
        extra = [r.split("#")[0].strip().upper() for r in righe]
        extra = [t for t in extra if t]
        # «# solo-grafico»: serie e range sì, avvisi Telegram/email no (indici e materie prime).
        silenziosi = {r.split("#")[0].strip().upper() for r in righe if "solo-grafico" in r and r.split("#")[0].strip()}
        tickers = sorted(dict.fromkeys(tickers + extra))
        print(f"Titoli extra a mano: {len(extra)}")
    prezzi = bio.scarica_giornalieri(tickers)
    print(f"Prezzi scaricati: {len(prezzi)}/{len(tickers)}")
    if len(prezzi) < max(1, len(tickers) // 2):
        print("::error::Meno della metà dei titoli scaricata: giro annullato, stato NON toccato")
        return 1

    stato = engine.carica_stato(DATA / "bases.json")
    try:      # range corretti a mano dal sito: {"TICKER|TF": {"top":…, "bottom":…}}
        overrides = json.loads((DATA / "override.json").read_text(encoding="utf-8"))
    except Exception:
        overrides = {}
    eventi, serie, titoli = [], {}, {}
    for t, d in prezzi.items():
        giorn = detect.barre_chiuse_giornaliere(d, adesso)
        sett = detect.settimanali_chiuse(giorn, adesso)
        try:
            eventi += engine.aggiorna_titolo(
                stato, t, {"1W": sett["Close"], "1D": giorn["Close"]}, oggi, overrides)
        except Exception as e:
            print(f"⚠️ {t}: {type(e).__name__}: {e}")
        if not giorn.empty:   # massimo storico sui dati scaricati (rettificati)
            i_ath = giorn["High"].idxmax()
            ath, ult = float(giorn["High"].max()), float(giorn["Close"].iloc[-1])
            titoli[t] = {"ath": round(ath, 4), "ath_data": str(i_ath)[:10],
                         "dist_ath": round(ult / ath - 1, 4), "ultimo": round(ult, 4)}
        for tf, df in (("1W", sett), ("1D", giorn)):
            b = stato.get(f"{t}|{tf}")
            # il grafico serve per le basi attive e per le uscite osservate da noi;
            # le uscite «storiche» (già uscite alla prima vista) restano solo in tabella.
            if t in silenziosi or (b and (b["stato"] in ("rallenta", "in_range") or not b.get("prima_vista"))):   # indici/materie prime: grafico sempre
                serie.setdefault(t, {})[tf] = bio.serie_grafico(df, BARRE_GRAFICO[tf])
    # titoli usciti dall'elenco del vecchio portale: si tolgono
    # Si tolgono SOLO i titoli non più richiesti. Un titolo richiesto ma non scaricato in questo giro (Yahoo a singhiozzo, lotto caduto)
    # resta com'è: prima veniva cancellato con range congelato, retest già avvisato e correzioni a mano (bug trovato il 6/12/2026).
    for k in [k for k in stato if k.split("|")[0] not in set(tickers)]:
        stato.pop(k)
    mancanti = [t for t in tickers if t not in prezzi]
    if mancanti:
        print(f"⚠️ Non scaricati in questo giro ({len(mancanti)}): stato e grafici precedenti conservati: {', '.join(mancanti[:20])}{'…' if len(mancanti) > 20 else ''}")

    # Retest tenuti nuovi delle uscite osservate (info di lettura): usa le barre giornaliere CHIUSE.
    chiuse = {t: detect.barre_chiuse_giornaliere(d, adesso) for t, d in prezzi.items()}
    retest = alert.retest_nuovi(stato, chiuse, oggi)
    print(f"Ritorni al livello rotto calcolati: {rt.aggiorna_ritorni(stato, chiuse)} basi")
    engine.salva_stato(stato, DATA / "bases.json")
    sito = SITO
    sito.mkdir(parents=True, exist_ok=True)
    try:      # titoli non scaricati in questo giro: restano ATH/ultimo e grafico dell'ultimo giro riuscito
        vecchi_titoli = json.loads((sito / "index.json").read_text(encoding="utf-8")).get("titoli", {})
    except Exception:
        vecchi_titoli = {}
    for t in mancanti:
        if t in vecchi_titoli and t not in titoli:
            titoli[t] = vecchi_titoli[t]
    (sito / "index.json").write_text(json.dumps(
        {"aggiornato": adesso.isoformat(timespec="seconds"),
         "titoli": {t: v for t, v in titoli.items() if any(k.startswith(t + "|") for k in stato)},
         "basi": [{"chiave": k, **v} for k, v in sorted(stato.items())]},
        ensure_ascii=False), encoding="utf-8")
    # Un file per titolo, una barra per riga: i commit giornalieri restano piccoli
    # (git salva solo le righe cambiate) e il sito scarica solo i grafici che apre.
    cartella = sito / "serie"
    cartella.mkdir(exist_ok=True)
    conservare = {bio.nome_file(t) for t in mancanti}      # grafico dell'ultimo giro riuscito
    for vecchio in cartella.glob("*.json"):
        if vecchio.stem not in conservare:
            vecchio.unlink()
    for t, per_tf in serie.items():
        corpo = ",\n".join(
            f'"{tf}":[\n' + ",\n".join(json.dumps(b, separators=(",", ":")) for b in barre) + "\n]"
            for tf, barre in per_tf.items())
        (cartella / (bio.nome_file(t) + ".json")).write_text("{\n" + corpo + "\n}\n", encoding="utf-8")
    (sito / "serie.json").unlink(missing_ok=True)

    # Fondamentali e profilo per il riassunto AI: titoli con una card visibile + tutto l'elenco dello screening (D1),
    # rinnovati al massimo una volta ogni 7 giorni e con un tetto di scaricamenti per giro (basewatch/fond.py).
    fond_dir = sito / "fond"
    fond_dir.mkdir(exist_ok=True)
    visibili = {k.split("|")[0] for k, v in stato.items() if not v.get("prima_vista")}
    screening = alert.tickers_screening()
    titoli = fond.ordine(visibili, screening)
    tenere = {bio.nome_file(t) for t in titoli}
    if screening:        # con D1 non raggiungibile NON si cancella nulla: l'elenco sarebbe incompleto
        for f in fond_dir.glob("*.json"):
            if f.stem not in tenere:
                f.unlink()

    def _vecchio(t):
        try:
            return json.loads((fond_dir / (bio.nome_file(t) + ".json")).read_text(encoding="utf-8"))
        except Exception:
            return None
    nuovi = 0
    for t in fond.da_scaricare(titoli, _vecchio, oggi):
        dati = bio.fondamentali(t)
        (fond_dir / (bio.nome_file(t) + ".json")).write_text(
            json.dumps({"v": fond.VERSIONE, "aggiornato": str(oggi), "dati": dati}, indent=1, ensure_ascii=False, sort_keys=True), encoding="utf-8")
        nuovi += 1
        time.sleep(0.2)
    print(f"Fondamentali aggiornati: {nuovi} (titoli coperti: {len(titoli)}, con card visibile: {len(visibili)})")

    # Avvisi SOLO per la rottura verso l'alto (scelta di Marco, 6/11/2026): l'uscita verso il basso resta
    # nello stato e nel sito, ma non genera Telegram né email.
    uscite = [e for e in eventi if e["tipo"] == "uscita_sopra"]
    avvisi = [e for e in uscite + retest if e["ticker"] not in silenziosi]
    uscite = [e for e in uscite if e["ticker"] not in silenziosi]
    retest = [e for e in retest if e["ticker"] not in silenziosi]
    # Avvisi non consegnati nei giri precedenti (Telegram giù, 429…): si ritentano. Ogni avviso (nuovo o pendente) è scritto in
    # data/alert_pendenti.json PRIMA dell'invio e tolto solo a consegna avvenuta: lo stato è già salvato e un'uscita non si rigenera.
    FILE_PENDENTI = DATA / "alert_pendenti.json"
    da_inviare, scartati = pend.unisci(pend.carica(FILE_PENDENTI), avvisi, oggi)
    for v in scartati:
        print(f"⚠️ avviso scartato dopo {pend.ETA_MAX_GIORNI} giorni di tentativi: {v.get('evento', {}).get('ticker')} {v.get('evento', {}).get('tipo')}")
    pend.salva(FILE_PENDENTI, da_inviare)
    nuovi_chiavi = {pend.chiave(e) for e in avvisi}
    punteggi = alert.leggi_punteggi([v["evento"]["ticker"] for v in da_inviare])     # da D1; {} se non raggiungibile
    mappa_us = gf.carica_mappa_us()
    # Link TradingView SEMPRE nel messaggio (Telegram ed email); grafico a candele come immagine (28/11/2026, richiesta di Marco).
    testi = [alert.messaggio_unificato(e, punteggi.get(e["ticker"]), oggi, link=gf.url_tv(e["ticker"], mappa_us)) for e in avvisi]
    rimasti = []
    for v in da_inviare:
        e = v["evento"]
        testo = alert.messaggio_unificato(e, punteggi.get(e["ticker"]), oggi, link=gf.url_tv(e["ticker"], mappa_us))
        foto = None
        try:
            giorn = chiuse.get(e["ticker"])
            if giorn is not None and not giorn.empty:
                foto = gf.grafico_png(e, giorn if e["tf"] == "1D" else detect.settimanali_chiuse(giorn, adesso))
        except Exception as x:
            print(f"⚠️ grafico non creato per {e['ticker']}: {type(x).__name__}: {x}")
        # chi l'ha già ricevuto (iscritti, se il fallimento riguardava solo le chat dei secret) non lo riceve due volte
        esito = bio.invia_telegram_esito(testo, foto, a="principali" if v.get("iscritti_ok") else "tutti")
        v["iscritti_ok"] = bool(v.get("iscritti_ok") or esito["iscritti"])
        ok = esito["principali"] and v["iscritti_ok"]
        if ok:    # copia nell'archivio del sito (pagina «Allert», 90 giorni); best-effort, non blocca nulla
            aa.archivia(testo, "range" if e["tipo"] == "uscita_sopra" else "retest", e["ticker"], gf.url_tv(e["ticker"], mappa_us),
                        chiave=f"{e['tipo']}:{e['ticker']}:{e['tf']}:{e['data']}")
        else:
            v["tentativi"] = int(v.get("tentativi", 0)) + 1
            rimasti.append(v)
        print(f"{e['tipo']} {e['ticker']} {e['tf']}: Telegram {'ok' if ok else 'NON consegnato (si ritenta al prossimo giro)'} · grafico {'sì' if foto else 'no'} · punteggio {'sì' if e['ticker'] in punteggi else 'no'}"
              + ("" if pend.chiave(e) in nuovi_chiavi else " · (pendente da un giro precedente)"))
    pend.salva(FILE_PENDENTI, rimasti)
    if rimasti:
        print(f"::warning::{len(rimasti)} avviso/i Telegram non consegnato/i: restano in data/alert_pendenti.json")
    if avvisi:      # email solo per gli eventi NUOVI di questo giro: i pendenti l'hanno già avuta
        ogg, corpo = engine.email_uscite(uscite, os.environ.get("SITO_URL", ""), testi)
        if retest:
            ogg = (f"Basewatch: {len(uscite)} uscite e {len(retest)} retest" if uscite
                   else f"Basewatch: {len(retest)} retest del livello rotto")
        print(f"Email: {'ok' if bio.invia_email(ogg, corpo) else 'NON inviata (non configurata o errore)'}")
    print(f"Basi attive: {sum(1 for v in stato.values() if v['stato'] in ('rallenta', 'in_range'))} · "
          f"nuove: {sum(1 for e in eventi if e['tipo'] == 'nuova_base')} · uscite: {len(uscite)} · retest: {len(retest)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
