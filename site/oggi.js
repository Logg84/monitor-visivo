// Pagina «Oggi»: riassunto di ciò che c'è già nelle altre pagine (allert, uscite dal range, watchlist, punteggi). Nessun calcolo nuovo.
(() => {
  "use strict";
  const { $, esc, num, fmt, api } = window.C;
  const TIPO = { segnale: "Segnale", range: "Uscita dal range", retest: "Retest", regime: "Cambio di regime", settore: "Settore", evento: "Evento", insider: "Insider", altro: "Allert" };
  const riga = (ticker, testo, sotto, barra, destra, classe = "") => `<div class="riga ${classe}"><b${ticker ? ` class="tk" data-scheda="${esc(ticker)}"` : ""}>${esc(ticker || "")}</b><div>${testo}<small>${sotto}</small></div>${barra}<span class="dx">${destra}</span></div>`;
  const vuoto = (t) => `<p class="vuoto2">${t}</p>`;
  const giorno = (iso) => { const d = new Date(iso); if (Number.isNaN(+d)) return ""; return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit" }); };

  async function allert() {
    const r = await api("/api/allert?limite=6");
    if (!r.ok) { $("allert").innerHTML = vuoto("Allert non disponibili in questo momento."); return; }
    let visto = 0; try { visto = parseInt(localStorage.getItem("allert_visto"), 10) || 0; } catch (e) { /* senza memoria nessuna evidenza */ }
    const v = r.dati.allert || [];
    $("allert").innerHTML = v.length ? v.map((a) => {
      const righe = String(a.testo || "").split("\n").map((x) => x.replace(/[*_`]/g, "").trim()).filter((x) => x && !/https?:\/\//.test(x));
      return riga(a.ticker, esc(TIPO[a.tipo] || TIPO.altro), esc(righe.slice(a.ticker ? 1 : 0, a.ticker ? 3 : 2).join(" · ") || righe[0] || ""), "", esc(giorno(a.creato)), visto && a.id > visto ? "nuovo" : "");
    }).join("") : vuoto("Nessun allert negli ultimi 90 giorni.");
  }

  // La base da mostrare per un titolo: la giornaliera, altrimenti la settimanale.
  const posizione = (b, prezzo) => (b && b.top > b.bottom && num(prezzo) !== null ? (prezzo - b.bottom) / (b.top - b.bottom) : null);
  const NOME = { in_range: "In range", rallenta: "Range in rallentamento", uscito_sopra: "Uscito sopra il range", uscito_sotto: "Uscito sotto il range" };

  async function avvia() {
    const oggi = new Date().toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
    $("titolo").textContent = `Oggi, ${oggi}`;
    allert();
    let ix = { basi: [], titoli: {} };
    try { ix = await (await fetch("data/index.json", { cache: "no-cache" })).json(); } catch (e) { /* resta vuoto */ }
    const basi = {};
    for (const b of ix.basi || []) { const [t, tf] = b.chiave.split("|"); (basi[t] || (basi[t] = {}))[tf] = b; }
    const base = (t) => (basi[t] ? basi[t]["1D"] || basi[t]["1W"] : null);
    await window.Live.carica();
    $("sottotitolo").textContent = `Range aggiornati il ${String(ix.aggiornato || "").slice(0, 10).split("-").reverse().join("/") || "n/d"}${window.Live.ora() ? `, prezzi di giornata delle ${window.Live.ora()}` : ""}.`;

    const uscite = (ix.basi || []).filter((b) => /^uscito/.test(b.stato) && !b.prima_vista)
      .sort((a, b) => String(b.uscito_il || "").localeCompare(String(a.uscito_il || ""))).slice(0, 5);
    $("uscite").innerHTML = uscite.length ? uscite.map((b) => {
      const [t, tf] = b.chiave.split("|");
      return riga(t, esc(NOME[b.stato]), `${tf === "1W" ? "settimanale" : "giornaliero"}, chiusura ${fmt(b.ultimo)}`, window.Range.barra(posizione(b, b.ultimo), b.stato), esc(String(b.uscito_il || "").slice(5).split("-").reverse().join("/")));
    }).join("") : vuoto("Nessuna uscita registrata.");

    const [scr, wl] = await Promise.all([api("/api/screening"), api("/api/dati/watchlist")]);
    const righe = scr.ok && scr.dati ? scr.dati.righe || [] : [], perTicker = Object.fromEntries(righe.map((r) => [r.ticker, r]));
    const prezzo = (t) => { const l = window.Live.di(t); if (l) return { p: l.p, v: l.v }; const x = perTicker[t]?.extra?.Prezzo ?? ix.titoli?.[t]?.ultimo; return { p: num(x), v: null }; };
    const titolo = (t) => {
      const q = prezzo(t), b = base(t), punti = num(perTicker[t]?.punti);
      const var_ = num(q.v) === null ? "" : ` <span class="${q.v < 0 ? "neg" : ""}">oggi ${q.v > 0 ? "+" : ""}${fmt(q.v, 1)}%</span>`;
      return riga(t, `${fmt(q.p)}${var_}`, b ? esc(NOME[b.stato]) : "nessun range riconosciuto", b ? window.Range.barra(posizione(b, q.p), b.stato) : "", punti === null ? "–" : `${punti}/6`);
    };
    const punti = (t) => num(perTicker[t]?.punti) ?? -1;

    if (wl.ok && wl.dati?.dati) {
      const miei = (wl.dati.dati.entries || []).map((e) => e.ticker).sort((a, b) => punti(b) - punti(a) || a.localeCompare(b)).slice(0, 8);
      $("miei").innerHTML = miei.length ? miei.map(titolo).join("") : vuoto('La tua watchlist è vuota. <a href="watchlist.html">Aggiungi un titolo</a>.');
    } else $("miei").innerHTML = vuoto("Watchlist non disponibile in questo momento.");

    const forti = righe.filter((r) => num(r.punti) > 0).sort((a, b) => b.punti - a.punti || a.ticker.localeCompare(b.ticker)).slice(0, 5);
    $("forti").innerHTML = forti.length ? forti.map((r) => titolo(r.ticker)).join("") : vuoto(scr.ok ? "Nessun titolo con punteggio." : "Punteggi non disponibili in questo momento.");
  }
  avvia();
})();
