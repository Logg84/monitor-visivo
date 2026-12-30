// Finestra di dettaglio di un titolo (stessa scheda di «Basi di accumulo»): grafico con range, POC/VWAP e livelli personali + tutte le informazioni.
// Uso: Scheda.apri("ADBE"). Un clic su un elemento con data-scheda="TICKER" la apre. I dati riservati (screening, watchlist) richiedono il login.
window.Scheda = (() => {
  const LIB = "vendor/lightweight-charts.standalone.production.js";
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const nz = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  const nomeFile = (t) => [...t].map((c) => (/[A-Za-z0-9\-_.]/.test(c) ? c : "_")).join("");
  const fmt = (v) => (nz(v) === null ? "–" : Number(v).toLocaleString("it-IT", { maximumFractionDigits: 2 }));
  let cache = null, libP = null, chart = null, sinP = null;
  const sintesiLib = () => sinP || (sinP = window.Sintesi ? Promise.resolve() : new Promise((ok, ko) => {
    const s = document.createElement("script"); s.src = "sintesi.js"; s.onload = ok; s.onerror = ko; document.head.append(s); }));
  let ritP = null;
  const ritLib = () => ritP || (ritP = window.Ritorni ? Promise.resolve() : new Promise((ok) => {
    const s = document.createElement("script"); s.src = "retest.js"; s.onload = ok; s.onerror = ok; document.head.append(s); }));
  const ritTxt = (b) => (window.Ritorni && b && b.stato === "uscito_sopra" && !b.prima_vista ? window.Ritorni.testo(b) : "");
  let tvP = null;
  const tvMappa = () => tvP || (tvP = (window.TvLink ? Promise.resolve() : new Promise((ok) => {
    const s = document.createElement("script"); s.src = "tvlink.js"; s.onload = ok; s.onerror = ok; document.head.append(s); }))
    .then(() => fetch("borse_us.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}))));
  const vistaSalvata = () => { try { return localStorage.getItem("scheda-vista") === "completa" ? "completa" : "semplice"; } catch (e) { return "semplice"; } };
  const salvaVista = (v) => { try { localStorage.setItem("scheda-vista", v); } catch (e) { /* senza storage resta solo per questa apertura */ } };

  const libreria = () => libP || (libP = window.LightweightCharts ? Promise.resolve() : new Promise((ok, ko) => {
    const s = document.createElement("script"); s.src = LIB; s.onload = ok; s.onerror = ko; document.head.append(s); }));
  const caricaLive = () => (window.Live ? Promise.resolve() : new Promise((ok) => { const s = document.createElement("script"); s.src = "live.js"; s.onload = ok; s.onerror = ok; document.head.append(s); }))
    .then(() => (window.Live ? window.Live.carica() : null));
  async function dati() {
    if (cache) return cache;
    const j = (u) => fetch(u, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [ix, sc, wl] = await Promise.all([j("data/index.json"), j("/api/screening"), j("/api/dati/watchlist")]);
    const scr = {}; for (const r of (sc && sc.righe) || []) scr[r.ticker] = r;
    await caricaLive(); if (window.Live) window.Live.applica(Object.values(scr));
    const w = {}; for (const e of ((wl && wl.dati) || {}).entries || []) w[e.ticker] = e;
    const basi = {}; for (const b of (ix && ix.basi) || []) { const [t, tf] = String(b.chiave).split("|"); (basi[t] = basi[t] || {})[tf] = b; }
    return (cache = { scr, w, basi, puoMod: !!(wl && wl.puo_modificare), dataScr: sc && sc.data, ath: (ix && ix.titoli) || {} });
  }
  class Rettangolo {
    constructor(t1, top, bottom, colore) { this.t1 = t1; this.top = top; this.bottom = bottom; this.colore = colore; }
    attached({ chart: c, series }) { this.chart = c; this.series = series; }
    detached() {} updateAllViews() {}
    paneViews() { return [{ zOrder: () => "bottom", renderer: () => ({ draw: (t) => this.disegna(t) }) }]; }
    disegna(target) {
      target.useBitmapCoordinateSpace((s) => {
        const x1 = this.chart.timeScale().timeToCoordinate(this.t1), y1 = this.series.priceToCoordinate(this.top), y2 = this.series.priceToCoordinate(this.bottom);
        if (y1 == null || y2 == null) return;
        const xa = Math.max(0, x1 == null ? 0 : x1) * s.horizontalPixelRatio;
        s.context.fillStyle = this.colore;
        s.context.fillRect(xa, Math.min(y1, y2) * s.verticalPixelRatio, s.bitmapSize.width - xa, Math.abs(y2 - y1) * s.verticalPixelRatio);
      });
    }
  }
  const zona = (t) => { const m = /([\d.]+)\s*[–-]\s*([\d.]+)/.exec(String(t || "")); return m ? [Number(m[1]), Number(m[2])] : null; };
  // POC e zone volumetriche usano lo storico lungo: se il livello sta oltre 2× o sotto la metà del prezzo (titolo salito o sceso molto) non è un livello operativo:
  // non si disegna e non si elenca (il dato resta nell'export). Vale per Z1c (POC) e per le zone Z1/Z2.
  const fuoriScala = (x, k) => {
    if (k !== "Z1c" && k !== "Z1" && k !== "Z2") return false;
    const p = nz(x.Prezzo); let l = nz(x[k]);
    if (k !== "Z1c") { const z = zona(x[k]); l = z ? (z[0] + z[1]) / 2 : null; }
    return p !== null && p > 0 && l !== null && l > 0 && (p / l > 2 || p / l < 0.5);
  };
  // Due etichette di livello più vicine di così (in pixel verticale) si accavallano:
  // sui range stretti le etichette si tolgono (la linea resta), top e bottom mai.
  const SOGLIA_ETICHETTE_PX = 14;
  const SEZ = [
    ["Segnale", ["Segnale", "Seg_Punti", "Origine_Segnale", "Priorità", "Confluenza", "Trend", "In zona", "Sifrediana_Today"]],
    ["Prezzo e tecnica", ["Prezzo", "Prezzo_live", "Var_oggi_%", "DD%", "DD_2a%", "RSI", "ATR%", "SMA50", "SMA200", "Dist_SMA200%", "Sopra_SMA200", "W_SMA13", "W_SMA52", "Ret_4s%", "RS_4s%"]],
    ["Livelli", ["Z1c", "VWAP60", "VWA1", "VWA2", "VWA3", "Z1", "Z2", "Bottom", "Bottom_DD", "Bottom_RSI", "Bottom_Zona", "Bottom_Decel"]],
    ["Qualità e fondamentali", ["Health", "H_ROE", "H_DE", "H_Margine", "H_Crescita", "H_FCF", "PE_trailing", "PE_forward", "EV_EBITDA", "P_S", "Qualita_Dati"]],
    ["Wyckoff, insider, squeeze", ["Wyckoff", "W_Score", "Insider_Cluster", "WI_Confluence", "Short_Float_%", "Squeeze"]],
    ["Settore", ["Settore", "Sector", "SectorETF", "SectorScore", "Δ EW−CW", "Vento", "Sotto-settore", "SottoScore", "SottoΔ", "Z_Sconto_Settore", "Z_Medio_Settore"]],
    ["Bonus (somma di lettura)", ["Bonus_Settore", "Bonus_Confluenza", "Bonus_Sifrediana", "Bonus_Insider", "Bonus_WI", "Bonus_Regime", "Bonus_Volatilita", "Bonus_Compresso", "Bonus_Totale"]],
  ];
  const ETI = { Prezzo_live: "Prezzo live (informativo)", "Var_oggi_%": "Var oggi %", Z1c: "POC (centro zona 1)", VWA1: "VWAP ancorato 1", VWA2: "VWAP ancorato 2", VWA3: "VWAP ancorato 3", Seg_Punti: "Punti del segnale", H_ROE: "ROE", H_DE: "Debito/Equity", H_Margine: "Margine", H_Crescita: "Crescita", H_FCF: "Free cash flow", "DD%": "Dal massimo di 5 anni %", "DD_2a%": "Dal massimo di 2 anni %" };
  const fx = (v) => (typeof v === "boolean" ? (v ? "sì" : "no") : typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : String(v));

  function sezioni(sc, w) {
    const g = el("div", "sezioni");
    const sez = (t, voci) => { if (!voci.length) return; const s = el("section"), det = el("details"); det.open = g.children.length < 2; det.append(el("summary", null, t)); s.append(det);
      for (const [k, v] of voci) { const r = el("div"); r.append(el("span", null, k), el("b", null, v)); det.append(r); } g.append(s); };
    if (sc) {
      const x = sc.extra || {};
      for (const [t, ks] of SEZ) {
        const pieni = ks.filter((k) => x[k] !== undefined && x[k] !== null && x[k] !== "" && x[k] !== "—");
        const voci = pieni.filter((k) => !fuoriScala(x, k)).map((k) => [ETI[k] || k, k === "Seg_Punti" ? x[k] + "/6" : fx(x[k])]);
        if (pieni.some((k) => fuoriScala(x, k))) voci.push(["POC e zone volumetriche", "non mostrati: troppo lontani dal prezzo"]);
        sez(t, voci);
      }
      sez("Flag del segnale", ["B", "C", "G", "D", "E"].filter((k) => x["Seg_" + k] !== undefined && x["Seg_" + k] !== null).map((k) => [k, x["Seg_" + k] ? "✔" : "·"]));
    }
    if (w) sez("Watchlist", [["Origine", w.origin === "manual" ? "👤 manuale" : "🤖 automatica"], ["Aggiunto", (w.created || "").slice(0, 10)], ["Ultima revisione", (w.last_reviewed || "").slice(0, 10)],
      ["Livelli personali", ["L1", "L2", "L3"].filter((k) => w.levels && w.levels[k]).map((k) => `${k} ${w.levels[k]}`).join(" · ") || "–"], ["Data target", w.target_date || "–"],
      ["Settore (file)", [w.sector, w.sub].filter(Boolean).join(" / ") || "–"]].filter(([, v]) => v !== "–" && v !== ""));
    if (!g.children.length) g.append(el("p", "nota", "Nessuna scheda di screening per questo simbolo (indici e materie prime hanno solo grafico e range); se è un titolo, effettua il login."));
    return g;
  }

  function chiudi() { if (chart) { chart.remove(); chart = null; } document.getElementById("scheda-ov")?.remove(); document.body.style.overflow = ""; document.removeEventListener("keydown", tasto); }
  const tasto = (e) => { if (e.key === "Escape") chiudi(); };

  async function apri(ticker) {
    chiudi();
    const ov = el("div", "scheda-ov"); ov.id = "scheda-ov"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true");
    const fin = el("div", "scheda"); ov.append(fin); document.body.append(ov); document.body.style.overflow = "hidden";
    ov.addEventListener("click", (e) => { if (e.target === ov) chiudi(); }); document.addEventListener("keydown", tasto);
    const testa = el("div", "scheda-testa"), titolo = el("div", "scheda-titolo"); titolo.append(el("h2", null, ticker)); testa.append(titolo);
    const x = el("button", "az", "✕ Chiudi"); x.type = "button"; x.addEventListener("click", chiudi); testa.append(x); fin.append(testa);
    const corpo = el("div"); corpo.append(el("p", "nota", "Caricamento…")); fin.append(corpo);
    const d = await dati(), sc = d.scr[ticker], w = d.w[ticker], basi = d.basi[ticker] || {};
    const prop = (window.SchedaExtra || {})[ticker];   // pagina Proposte: livelli e dati della proposta
    await ritLib();
    if (!document.getElementById("scheda-ov")) return;                       // chiusa nel frattempo
    corpo.replaceChildren();
    const badge = el("div", "scheda-badge");
    const stati = el("div", "scheda-stati"), ex = (sc && sc.extra) || {};
    const prezzo = nz(ex.Prezzo_live) !== null ? ex.Prezzo_live : nz(ex.Prezzo), var_ = nz(ex["Var_oggi_%"]);
    if (prezzo !== null) titolo.append(el("span", "scheda-prezzo", fmt(prezzo)));
    if (var_ !== null) titolo.append(el("span", var_ < 0 ? "neg" : var_ > 0 ? "pos" : "muted", `oggi ${var_ > 0 ? "+" : ""}${fmt(var_)}%`));
    for (const tf of ["1W", "1D"]) { const b = basi[tf]; if (b) stati.append(el("span", `badge b-${b.stato}`, `${tf === "1W" ? "Sett." : "Giorn."}: ${({ in_range: "in range", rallenta: "rallenta", uscito_sopra: "uscito sopra", uscito_sotto: "uscito sotto" })[b.stato] || b.stato}`)); }
    for (const tf of ["1W", "1D"]) { const x = ritTxt(basi[tf]); if (x) stati.append(el("span", "badge", `${tf === "1W" ? "Sett." : "Giorn."}: ${x.toLowerCase()}`)); }
    if (sc && sc.punti != null && sc.segnale && sc.segnale !== "—") { const p = el("span", "scheda-punti"); p.innerHTML = window.Segni ? "punteggio " + window.Segni.punti(Number(sc.punti)) : ""; if (!window.Segni) p.textContent = `punteggio ${sc.punti}/6`; stati.append(p); }
    if (w) stati.append(el("span", "badge b-manuale", w.origin === "manual" ? "👀 watchlist 👤" : "👀 watchlist 🤖"));
    titolo.append(stati);
    const tv = el("a", "link", "📈 TradingView"); tv.href = "https://www.tradingview.com/chart/?symbol=" + encodeURIComponent(ticker); tvMappa().then((m) => { if (window.TvLink) tv.href = window.TvLink.url(ticker, m); }); tv.target = "_blank"; tv.rel = "noopener noreferrer";
    const yf = el("a", "link", "Yahoo Finance"); yf.href = "https://finance.yahoo.com/quote/" + encodeURIComponent(ticker); yf.target = "_blank"; yf.rel = "noopener noreferrer";
    badge.append(tv, yf); if (window.Ricerca) badge.append(window.Ricerca.bottone(ticker, sc && (sc.nome || (sc.extra || {}).Nome), "link")); corpo.append(badge);
    if (d.puoMod && !w) {                                           // «Promuovi in watchlist»: solo per chi può scrivere
      const bw = el("button", "az pri", "👀 Aggiungi alla watchlist"); bw.type = "button";
      const es = el("span", "muted"); bw.addEventListener("click", async () => {
        bw.disabled = true; es.textContent = "Salvo…";
        try {
          const r = await fetch("/api/watchlist", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "add", ticker, levels: {}, target_date: null }) });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.errore || "errore " + r.status);
          d.w[ticker] = { ticker, origin: "manual", created: new Date().toISOString(), levels: {} }; bw.remove(); es.textContent = "✅ Aggiunto alla watchlist (👤 manuale)";
        } catch (e) { bw.disabled = false; es.textContent = "❌ " + e.message; }
      });
      badge.append(bw, es);
    }
    {                                                               // spiegazione AI (stesso motore di «Basi di accumulo»)
      const ba = el("button", "az", "🧠 Spiegazione AI"); ba.type = "button";
      const box = el("div", "scheda-ai"); box.hidden = true;
      ba.addEventListener("click", async () => {
        ba.disabled = true; box.hidden = false; box.replaceChildren(el("p", "nota", "Sto preparando la spiegazione… (può richiedere qualche secondo)"));
        try {
          const r = await fetch("/api/analisi", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticker }) });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.errore || "errore " + r.status);
          box.replaceChildren();
          for (const riga of String(j.testo).split(/\n+/).map((x) => x.trim()).filter(Boolean)) box.append(/^[A-ZÀ-Ü' ]{6,}:?$/.test(riga) ? el("h4", null, riga.replace(/:$/, "")) : el("p", null, riga));
          box.append(el("p", "nota", `Riassunto automatico dei numeri del portale (dati del ${j.aggiornato || "?"}${j.cache ? ", da cache" : ""}): non è un consiglio operativo.${Number.isFinite(j.analisi_restanti) ? ` Analisi AI rimaste oggi: ${j.analisi_restanti}.` : ""}`));
        } catch (e) { box.replaceChildren(el("p", "nota", "❌ " + e.message)); }
        ba.disabled = false;
      });
      badge.append(ba); corpo.append(box);
    }

    // Livello 1 («vista semplice»): 3 frasi + grafico. Livello 2 («vista completa»): tutte le sezioni quantitative.
    const pro = el("div", "scheda-pro");
    let vista = vistaSalvata();
    const barraVista = el("div", "scheda-vista");
    const applicaVista = () => { pro.hidden = vista !== "completa"; [...barraVista.children].forEach((b) => b.classList.toggle("pri", b.dataset.vista === vista)); };
    for (const [v, n] of [["semplice", "Vista semplice"], ["completa", "Vista completa"]]) {
      const bv = el("button", "az", n); bv.type = "button"; bv.dataset.vista = v;
      bv.addEventListener("click", () => { vista = v; salvaVista(v); applicaVista(); }); barraVista.append(bv);
    }
    corpo.append(barraVista);
    {
      const b = basi["1D"] || basi["1W"], dist = d.ath[ticker] && nz(d.ath[ticker].dist_ath), kpi = el("div", "scheda-kpi");
      const voce = (t, v, cls) => { if (v === null) return; const c = el("div"); c.append(el("span", null, t), el("b", cls || null, v)); kpi.append(c); };
      voce("Range", b ? `${fmt(b.bottom)} – ${fmt(b.top)}` : null);
      voce("Posizione nel range", b && b.top > b.bottom && nz(b.ultimo) !== null ? Math.round((b.ultimo - b.bottom) / (b.top - b.bottom) * 100) + "%" : null);
      voce("Dal massimo storico", nz(dist) !== null ? Math.round(dist * 100) + "%" : null, nz(dist) !== null && dist <= -0.25 ? "ambra" : "");
      voce("RSI", nz(ex.RSI) !== null ? String(Math.round(ex.RSI)) : null);
      if (kpi.children.length) corpo.append(kpi);
    }
    try {
      await sintesiLib();
      const s = window.Sintesi.frasi({ basi, ath: d.ath[ticker], punti: sc && sc.punti, segnale: sc && sc.segnale });
      if (s.frasi.length) {
        const bx = el("section", "sintesi" + (s.tf && basi[s.tf] ? " s-" + basi[s.tf].stato : "")); bx.setAttribute("aria-label", "In sintesi");
        bx.append(el("h3", null, "In sintesi"));
        const ol = el("ol"); for (const f of s.frasi) ol.append(el("li", null, f)); bx.append(ol, el("p", "nota", s.avviso));
        corpo.append(bx);
      }
    } catch (e) { /* senza sintesi la scheda funziona come prima */ }
    if (prop) {
      const bx = el("section", "sintesi"); bx.append(el("h3", null, prop.titolo));
      const ul = el("ul"); for (const f of prop.righe) ul.append(el("li", null, f)); bx.append(ul); corpo.append(bx);
      if ((prop.notizie || []).length) {
        const nx = el("section", "sintesi"); nx.append(el("h3", null, "Notizie"));
        const l = el("ul");
        for (const n of prop.notizie) {
          const li = el("li"), a = el("a", "link", n.titolo); a.href = /^https?:\/\//.test(n.link) ? n.link : "#"; a.target = "_blank"; a.rel = "noopener noreferrer";
          li.append(a, document.createTextNode(` · ${n.fonte} ${n.data}`)); l.append(li);
        }
        const bt = el("button", "az", "Riassumi in italiano"), out = el("p", "nota"); bt.type = "button";
        bt.addEventListener("click", async () => {
          bt.disabled = true; out.textContent = "Sto riassumendo…";
          try {
            const r = await fetch(`/api/proposte/riassunto?t=${encodeURIComponent(ticker)}`), j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j.errore || "errore " + r.status);
            out.textContent = j.testo + " (riassunto automatico dei soli titoli)";
          } catch (e) { out.textContent = "❌ " + e.message; bt.disabled = false; }
        });
        nx.append(l); if (prop.riassunto) nx.append(bt, out); corpo.append(nx);
      }
    }
    const leggiSerie = (u) => fetch(u, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const serie = (await leggiSerie(`data/serie/${nomeFile(ticker)}.json`)) || (prop ? await leggiSerie(`/api/proposte/serie?t=${encodeURIComponent(ticker)}`) : null);
    const tfs = ["1D", "1W"].filter((t) => serie && serie[t] && serie[t].length);
    if (tfs.length) {
      let tf = basi["1D"] || !basi["1W"] ? "1D" : "1W"; if (!tfs.includes(tf)) tf = tfs[0];
      const lv = { poc: true, vwap: true, anc: false, zone: false, miei: true, range: true };
      const barraTf = el("div", "scheda-barra"), box = el("div", "scheda-grafico"), barraLiv = el("div", "livelli");
      const disegna = async () => {
        await libreria(); if (chart) { chart.remove(); chart = null; } box.replaceChildren();
        const LW = window.LightweightCharts, b = basi[tf], xx = (sc && sc.extra) || {}, barre = serie[tf];
        chart = LW.createChart(box, { autoSize: true, layout: { background: { color: "transparent" }, textColor: css("--muto"), fontSize: 12 },
          grid: { vertLines: { color: css("--griglia-chart") }, horzLines: { color: css("--griglia-chart") } }, rightPriceScale: { borderColor: css("--bordo") },
          timeScale: { borderColor: css("--bordo"), timeVisible: false, rightOffset: 6 }, crosshair: { mode: 0 } });
        const c = chart.addSeries(LW.CandlestickSeries, { upColor: css("--verde"), downColor: css("--rosso"), borderVisible: false, wickUpColor: css("--verde"), wickDownColor: css("--rosso") });
        c.setData(barre.map((q) => ({ time: q.t, open: q.o, high: q.h, low: q.l, close: q.c })));
        const n = barre.length, v = tf === "1W" ? 156 : 260;
        if (n > v) chart.timeScale().setVisibleLogicalRange({ from: n - v, to: n + 5 }); else chart.timeScale().fitContent();
        // prima il range visibile (l'autoscala dipende dalle barre visibili),
        // poi si raccolgono le linee e si decide QUALI tengono l'etichetta:
        // top e bottom del range sempre; le altre solo se non si accavallano.
        const linee = [];
        if (b && lv.range) {
          c.attachPrimitive(new Rettangolo(b.inizio, b.top, b.bottom, css(b.stato === "in_range" ? "--verde" : b.stato === "rallenta" ? "--ambra" : b.stato === "uscito_sotto" ? "--rosso" : "--accento") + "2b"));
          linee.push({ prezzo: b.top, nome: "top", colore: css("--verde"), stile: 2, fissa: true });
          linee.push({ prezzo: b.bottom, nome: "bottom", colore: css("--rosso"), stile: 2, fissa: true });
        }
        if (lv.poc && nz(xx.Z1c) !== null && !fuoriScala(xx, "Z1c")) linee.push({ prezzo: xx.Z1c, nome: "POC", colore: css("--ambra"), stile: 0 });
        if (lv.vwap && nz(xx.VWAP60) !== null) linee.push({ prezzo: xx.VWAP60, nome: "VWAP60", colore: css("--viola"), stile: 0 });
        if (lv.anc) ["VWA1", "VWA2", "VWA3"].forEach((k, i) => { if (nz(xx[k]) !== null) linee.push({ prezzo: xx[k], nome: "VWAP anc." + (i + 1), colore: css("--rosa"), stile: 3 }); });
        if (lv.zone) for (const [k, col] of [["Z1", css("--ambra") + "24"], ["Z2", css("--ambra") + "14"]]) { const z = zona(xx[k]); if (z && !fuoriScala(xx, k)) c.attachPrimitive(new Rettangolo(barre[0].t, Math.max(...z), Math.min(...z), col)); }
        if (lv.miei && w && w.levels) for (const k of ["L1", "L2", "L3"]) if (nz(w.levels[k]) !== null && w.levels[k] > 0) linee.push({ prezzo: w.levels[k], nome: k + " (mio)", colore: css("--altro"), stile: 1 });
        if (prop) for (const [nome, prezzo, tono] of prop.linee) if (nz(prezzo) !== null) linee.push({ prezzo, nome, colore: css(tono), stile: 1 });
        const visibili = [];
        for (const l of linee) {
          const y = c.priceToCoordinate(l.prezzo);
          const libera = y == null || visibili.every((g) => g.y == null || Math.abs(g.y - y) >= SOGLIA_ETICHETTE_PX);
          if (l.fissa || libera) {
            l.y = y; visibili.push(l);
            c.createPriceLine({ price: l.prezzo, color: l.colore, lineWidth: l.fissa ? 2 : 1, lineStyle: l.stile, axisLabelVisible: true, title: l.nome });
          } else {
            c.createPriceLine({ price: l.prezzo, color: l.colore, lineWidth: 1, lineStyle: l.stile, axisLabelVisible: false, title: "" });
          }
        }
        box.dataset.etichette = visibili.map((l) => l.nome).join(" · ");   // quali etichette sono visibili (test e screen reader)
      };
      for (const t of tfs) { const bt = el("button", "az" + (t === tf ? " pri" : ""), t === "1W" ? "Settimanale" : "Giornaliero"); bt.type = "button";
        bt.addEventListener("click", () => { tf = t; [...barraTf.children].forEach((x2) => x2.classList.toggle("pri", x2 === bt)); disegna(); }); barraTf.append(bt); }
      const voci = [["range", "Range"], ["poc", "POC"], ["vwap", "VWAP 60"], ["anc", "VWAP ancorati"], ["zone", "Zone volumetriche"]];
      if (w && w.levels && Object.keys(w.levels).length) voci.push(["miei", "Miei livelli"]);
      barraLiv.append(el("span", "muted", "Sul grafico:"));
      for (const [k, n] of voci) { const l = el("label"), cb = el("input"); cb.type = "checkbox"; cb.checked = !!lv[k]; cb.addEventListener("change", () => { lv[k] = cb.checked; disegna(); }); l.append(cb, document.createTextNode(" " + n)); barraLiv.append(l); }
      const ridisegna = () => { if (!box.isConnected) { removeEventListener("tema-cambiato", ridisegna); return; } disegna().catch(() => {}); };
      addEventListener("tema-cambiato", ridisegna);   // nuovi colori del tema nel grafico aperto
      corpo.append(barraTf, box, barraLiv); disegna().catch(() => box.replaceChildren(el("p", "nota", "Grafico non disponibile.")));
      const b = basi[tf]; if (b) corpo.append(el("p", "nota", `Range ${tf === "1W" ? "settimanale" : "giornaliero"}: ${fmt(b.bottom)} – ${fmt(b.top)} · ampiezza ${nz(b.ampiezza) !== null ? Math.round(b.ampiezza * 100) + "%" : "–"} · ${b.barre ?? "–"} barre${ritTxt(b) ? " · " + ritTxt(b) : ""}`));
    } else corpo.append(el("p", "nota", "Grafico non disponibile: questo titolo non è nell'universo dei range di basewatch (le serie si generano solo per i titoli in watchlist con un range)."));
    pro.append(sezioni(sc, w));
    if (sc && d.dataScr) pro.append(el("p", "nota", `Dati dello screening del ${d.dataScr}. Lettura, mai ordine.`));
    corpo.append(pro); applicaVista();
  }
  document.addEventListener("click", (e) => { const t = e.target.closest("[data-scheda]"); if (t) { e.preventDefault(); e.stopPropagation(); apri(t.dataset.scheda); } }, true);
  return { apri, chiudi };
})();
