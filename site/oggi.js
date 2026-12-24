// Pagina «Oggi»: riassunto di ciò che c'è già nelle altre pagine (allert, uscite dal range, watchlist, punteggi). Nessun calcolo nuovo.
(() => {
  "use strict";
  const { $, esc, num, fmt, api } = window.C;
  const TIPO = { segnale: "Segnale", range: "Uscita dal range", retest: "Retest", regime: "Cambio di regime", settore: "Settore", evento: "Evento", insider: "Insider", altro: "Allert" };
  const ICONE = { segnale: "M4 17l5-6 4 3 7-8M15 6h5v5", range: "M4 4v16M20 4v16M8 12h13M17 8l4 4-4 4", insider: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6", altro: "M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4" };
  const icona = (t) => `<i class="ic ic-${ICONE[t] ? t : "altro"}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONE[t] || ICONE.altro}"/></svg></i>`;
  const stato = (st) => `<span class="badge b-${esc(st)}">${esc(NOME[st] || st)}</span>`;

  // Minigrafico: ultime 70 chiusure con la fascia del range. Se lo storico manca resta la barra.
  const serie = new Map(), scarica = (t) => {
    if (!serie.has(t)) serie.set(t, fetch(`data/serie/${[...t].map((c) => (/[A-Za-z0-9\-_.]/.test(c) ? c : "_")).join("")}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null));
    return serie.get(t);
  };
  const posto = (t, tf, b, prezzo) => (b ? `<span class="sp" data-t="${esc(t)}" data-tf="${tf}">${window.Range.barra(posizione(b, prezzo), b.stato)}</span>` : "");
  async function disegna(el, b) {
    const d = await scarica(el.dataset.t), c = ((d && d[el.dataset.tf]) || []).slice(-70).map((x) => num(x.c)).filter((x) => x !== null);
    if (c.length < 2 || !b || !(b.top > b.bottom)) return;
    const lo = Math.min(...c, b.bottom), hi = Math.max(...c, b.top), W = 140, H = 40;
    const x = (i) => (2 + i * (W - 6) / (c.length - 1)).toFixed(1), y = (v) => (3 + (hi - v) * (H - 6) / (hi - lo)).toFixed(1);
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="s-${esc(b.stato)}" role="img" aria-label="Prezzo e range, ultime ${c.length} barre"><rect x="0" width="${W}" y="${y(b.top)}" height="${(y(b.bottom) - y(b.top)).toFixed(1)}"/><polyline points="${c.map((v, i) => `${x(i)},${y(v)}`).join(" ")}"/><path d="M${x(c.length - 1)} ${y(c[c.length - 1])}h0"/></svg>`;
  }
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
      return riga(a.ticker, icona(a.tipo) + esc(TIPO[a.tipo] || TIPO.altro), esc(righe.slice(a.ticker ? 1 : 0, a.ticker ? 3 : 2).join(" · ") || righe[0] || ""), "", esc(giorno(a.creato)), visto && a.id > visto ? "nuovo" : "");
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
      return riga(t, stato(b.stato), `${tf === "1W" ? "settimanale" : "giornaliero"}, chiusura ${fmt(b.ultimo)}`, posto(t, tf, b, b.ultimo), esc(String(b.uscito_il || "").slice(5).split("-").reverse().join("/")));
    }).join("") : vuoto("Nessuna uscita registrata.");

    const [scr, wl] = await Promise.all([api("/api/screening"), api("/api/dati/watchlist")]);
    const righe = scr.ok && scr.dati ? scr.dati.righe || [] : [], perTicker = Object.fromEntries(righe.map((r) => [r.ticker, r]));
    const prezzo = (t) => { const l = window.Live.di(t); if (l) return { p: l.p, v: l.v }; const x = perTicker[t]?.extra?.Prezzo ?? ix.titoli?.[t]?.ultimo; return { p: num(x), v: null }; };
    const titolo = (t) => {
      const q = prezzo(t), b = base(t), punti = num(perTicker[t]?.punti);
      const var_ = num(q.v) === null ? "" : ` <span class="${q.v < 0 ? "neg" : q.v > 0 ? "pos" : ""}">oggi ${q.v > 0 ? "+" : ""}${fmt(q.v, 1)}%</span>`;
      return riga(t, `<span class="pz">${fmt(q.p)}</span>${var_}`, b ? stato(b.stato) : "nessun range riconosciuto", posto(t, basi[t]?.["1D"] ? "1D" : "1W", b, q.p), punti === null ? "–" : window.Segni.punti(punti, false));
    };
    const punti = (t) => num(perTicker[t]?.punti) ?? -1;

    if (wl.ok && wl.dati?.dati) {
      const miei = (wl.dati.dati.entries || []).map((e) => e.ticker).sort((a, b) => punti(b) - punti(a) || a.localeCompare(b)).slice(0, 8);
      $("miei").innerHTML = miei.length ? miei.map(titolo).join("") : vuoto('La tua watchlist è vuota. <a href="watchlist.html">Aggiungi un titolo</a>.');
    } else $("miei").innerHTML = vuoto("Watchlist non disponibile in questo momento.");

    const forti = righe.filter((r) => num(r.punti) > 0).sort((a, b) => b.punti - a.punti || a.ticker.localeCompare(b.ticker)).slice(0, 5);
    $("forti").innerHTML = forti.length ? forti.map((r) => titolo(r.ticker)).join("") : vuoto(scr.ok ? "Nessun titolo con punteggio." : "Punteggi non disponibili in questo momento.");
    // Lo storico si scarica solo per le righe che si avvicinano allo schermo.
    const oss = new IntersectionObserver((voci) => { for (const v of voci) if (v.isIntersecting) { oss.unobserve(v.target); disegna(v.target, basi[v.target.dataset.t]?.[v.target.dataset.tf]); } }, { rootMargin: "300px" });
    document.querySelectorAll(".sp").forEach((el) => oss.observe(el));
  }
  avvia();
})();
