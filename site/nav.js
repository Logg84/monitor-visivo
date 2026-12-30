// Menu unico e fisso: stesso ordine su tutte le pagine; la pagina corrente è evidenziata (non nascosta).
(() => {
  // Banner giallo per i guasti dell'API (rete, 5xx): prima l'errore compariva solo come testo piccolo in una pagina.
  // 401/403/404 sono risposte normali (accesso, dato non ancora caricato) e non lo attivano.
  const _fetch = window.fetch.bind(window);
  function banner(msg) {
    let b = document.getElementById("banner-api");
    if (!b) { b = document.createElement("div"); b.id = "banner-api"; b.setAttribute("role", "alert"); b.className = "banner-api"; document.body.prepend(b); }
    b.textContent = "⚠️ " + msg;
  }
  window.fetch = async (...a) => {
    const u = String(a[0] && a[0].url ? a[0].url : a[0]);
    try {
      const r = await _fetch(...a);
      if (r.status === 403 && u.includes("/api/") && !/richiedi\.html$/.test(location.pathname)) {   // verificato da Access ma non abilitato: vai alla richiesta
        r.clone().json().then((j) => { if (j && j.codice === "non_abilitato") setTimeout(() => location.replace("richiedi.html"), 2500); }).catch(() => {});
      }
      if (u.includes("/api/") && r.status >= 500) banner(`Alcuni dati non sono disponibili (errore ${r.status} del servizio). Riprova fra poco: i numeri che vedi potrebbero essere incompleti.`);
      return r;
    } catch (e) {
      if (u.includes("/api/")) banner("Alcuni dati non sono disponibili (connessione al servizio non riuscita). Riprova fra poco.");
      throw e;
    }
  };
  { const s = document.createElement("script"); s.src = "cardmobile.js"; s.defer = true; document.head.append(s); }   // tabelle → card su mobile
  // pos: 0 = limite basso del range, 1 = limite alto; fuori da 0–1 il punto esce dalla barra.
  window.Range = { barra(pos, stato) {
    if (typeof pos !== "number" || !Number.isFinite(pos)) return "";
    const colore = stato === "uscito_sopra" ? "var(--accento)" : stato === "uscito_sotto" ? "var(--rosso)" : stato === "rallenta" ? "var(--ambra)" : "var(--verde)";
    const x = pos > 1 ? 110 : pos < 0 ? -10 : Math.round(pos * 100);
    const testo = pos > 1 ? "sopra il range" : pos < 0 ? "sotto il range" : `al ${x}% del range`;
    return `<span class="rg" style="--c:${colore}" role="img" aria-label="Prezzo ${testo}" title="Prezzo ${testo}"><i style="left:${x}%"></i></span>`;
  } };
  // Segni visivi comuni alle pagine: punteggio a tacche, segnale colorato, sconto evidenziato. Solo estetica, nessun calcolo.
  window.Segni = {
    punti(p, numero = true) {
      if (typeof p !== "number" || !Number.isFinite(p)) return "";
      const tono = p >= 5 ? "alto" : p >= 4 ? "medio" : "";
      return `<span class="pun"><span class="met ${tono}" role="img" aria-label="${p} punti su 6" title="${p} punti su 6">${[0, 1, 2, 3, 4, 5].map((i) => `<i${i < p ? ' class="on"' : ""}></i>`).join("")}</span>${numero ? ` <b class="met-n ${tono}">${p}/6</b>` : ""}</span>`;
    },
    // html: testo già reso sicuro da chi chiama.
    segnale(testo, html) {
      const t = String(testo || ""), c = /🟢|FORTE/i.test(t) ? "verde" : /🟡|WATCH/i.test(t) ? "ambra" : "";
      return c ? `<span class="sgn sgn-${c}">${html}</span>` : html;
    },
    // Dal massimo: dal −25% in giù è la soglia «sconto» già usata dallo Screening.
    sconto(valore, html) { return typeof valore === "number" && valore <= -25 ? `<span class="sconto">${html}</span>` : html; },
  };
  // Icone uniformi al posto delle emoji in pulsanti, linguette ed etichette. Il testo dei commenti e le note non si toccano.
  const P = {
    campana: "M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4", fumetto: "M4 5h16v11H9l-5 4z", grafico: "M4 17l5-6 4 3 7-8M15 6h5v5", giu: "M4 7l5 6 4-3 7 8M15 18h5v-5",
    freccia: "M5 19L19 5M10 5h9v9", scintilla: "M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z", lente: "M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l5 5",
    espandi: "M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5", matita: "M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3", lista: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
    occhio: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7zM12 15a3 3 0 100-6 3 3 0 000 6z", persona: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6",
    auto: "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4", cestino: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13", spunta: "M5 13l4 4L19 7",
    aggiorna: "M20 11a8 8 0 10-2 6M20 4v7h-7", annulla: "M9 7L4 12l5 5M4 12h11a5 5 0 015 5", bersaglio: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 16a4 4 0 100-8 4 4 0 000 8z",
    etichetta: "M4 4h8l8 8-8 8-8-8zM8 8h.01", catena: "M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1", fulmine: "M13 3L5 14h6l-1 7 8-11h-6z",
    foglio: "M6 3h9l4 4v14H6zM14 3v5h5", avviso: "M12 4l9 16H3zM12 10v4M12 17h.01", clessidra: "M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9",
    bussola: "M12 21a9 9 0 100-18 9 9 0 000 18zM15 9l-2 5-4 1 2-5z", euro: "M17 6a7 7 0 100 12M5 10h8M5 14h8", sole: "M12 16a4 4 0 100-8 4 4 0 000 8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19", luna: "M20 14A8 8 0 1110 4a7 7 0 0010 10z",
  };
  const EMOJI = { "🔔": "campana", "💬": "fumetto", "📈": "grafico", "📉": "giu", "🚀": "freccia", "🧠": "scintilla", "🔎": "lente", "⤢": "espandi", "✎": "matita", "📋": "lista", "👀": "occhio", "👤": "persona", "👔": "persona", "🕯": "persona",
    "🤖": "auto", "🗑": "cestino", "✔": "spunta", "🔄": "aggiorna", "↩": "annulla", "🎯": "bersaglio", "🏷": "etichetta", "🔗": "catena", "⚡": "fulmine", "📄": "foglio", "⏳": "clessidra", "🧭": "bussola", "💲": "euro", "☀": "sole", "🌙": "luna" };
  const RE = new RegExp("(" + Object.keys(EMOJI).join("|") + ")\\uFE0F?", "g");
  const DOVE = "button,summary,a,label,th,h3,h4,.badge,.al-tipo,.bq,.chip,.tema", FUORI = ".al-testo,textarea,option,script,style,svg";
  function icone(radice) {
    const w = document.createTreeWalker(radice, NodeFilter.SHOW_TEXT), nodi = [];
    for (let n = w.currentNode; n; n = w.nextNode()) if (n.nodeType === 3) { RE.lastIndex = 0; if (RE.test(n.data) && n.parentElement && n.parentElement.closest(DOVE) && !n.parentElement.closest(FUORI)) nodi.push(n); }
    for (const n of nodi) {
      const pezzi = n.data.split(RE), f = document.createDocumentFragment();
      pezzi.forEach((t, i) => {
        if (i % 2 === 0) { if (t) f.append(t); return; }
        const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS("http://www.w3.org/2000/svg", "path");
        s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "ico ico-" + EMOJI[t]); s.setAttribute("aria-hidden", "true");
        p.setAttribute("d", P[EMOJI[t]]); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "2"); p.setAttribute("stroke-linecap", "round"); p.setAttribute("stroke-linejoin", "round");
        s.append(p); f.append(s);
      });
      // Un pulsante di sola icona deve restare leggibile da chi usa uno screen reader.
      const el = n.parentElement, soloIcona = !el.textContent.replace(RE, "").trim();
      if (soloIcona && el.title && !el.getAttribute("aria-label")) el.setAttribute("aria-label", el.title);
      n.replaceWith(f);
    }
  }
  const avviaIcone = () => {
    icone(document.body);
    new MutationObserver((mm) => { for (const m of mm) for (const n of m.addedNodes) { const e = n.nodeType === 1 ? n : m.target; if (e && e.isConnected) icone(e); } }).observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", avviaIcone); else setTimeout(avviaIcone, 0);
  const GRUPPI = [["", [["./", "Oggi"]]],
    ["Titoli", [["screening.html", "Screening"], ["basi.html", "Basi di accumulo"], ["unificato.html", "Vista unificata"]]],
    ["I miei", [["watchlist.html", "Watchlist"], ["portafoglio.html", "Portafoglio"], ["condiviso.html", "Condiviso"], ["allert.html", "Allert"]]],
    ["Mercato", [["notizie.html", "Notizie"], ["macro.html", "Macro"], ["settori.html", "Settori"], ["strumenti.html", "Indici / Materie prime"], ["calendario.html", "Calendario"], ["insider.html", "Insider"]]],
    ["Analisi", [["proposte.html", "Proposte"], ["report.html", "Report"], ["briefing.html", "Briefing del giorno"], ["backtest.html", "Backtest"]]]];
  const corrente = (location.pathname.split("/").pop() || "").replace(/\.html$/, "") || "index";
  const nomeFile = (h) => (h === "./" ? "index" : h.replace(/\.html$/, ""));
  const nav = document.getElementById("menu"); if (!nav) return;
  const testata = nav.parentElement;
  document.body.append(nav);
  const link = (href, nome, classe) => {
    const a = document.createElement("a"); a.href = href; a.textContent = nome; if (classe) a.className = classe;
    if (nomeFile(href) === corrente) a.setAttribute("aria-current", "page");
    return a;
  };
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt) e.textContent = txt; return e; };
  const marchio = el("div", "marchio");
  marchio.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" fill="none"><path d="M2 5h18M2 17h18" stroke="var(--muto)" stroke-width="2" stroke-dasharray="3 2"/><path d="M3 14l4-4 3 3 4-5 5-6" stroke="var(--accento)" stroke-width="2.4"/></svg>';
  marchio.append("basewatch");
  { const a = link("profilo.html", "", "profilo"); a.title = "Profilo"; a.setAttribute("aria-label", "Profilo");
    a.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6"/></svg>';
    marchio.append(a); }
  nav.append(marchio);
  for (const [titolo, voci] of GRUPPI) {
    if (titolo) nav.append(el("p", "gr", titolo));
    for (const [href, nome] of voci) nav.append(link(href, nome));
  }
  const gruppo = GRUPPI.find(([, voci]) => voci.some(([h]) => nomeFile(h) === corrente));
  // Telefono: linguette delle pagine dello stesso gruppo sotto il titolo e barra fissa in basso.
  if (gruppo && gruppo[1].length > 1) {
    const s = el("nav", "sotto"); s.setAttribute("aria-label", gruppo[0]);
    for (const [href, nome] of gruppo[1]) s.append(link(href, nome));
    testata.append(s);
    const att = s.querySelector("[aria-current]"); if (att) s.scrollLeft = Math.max(0, att.offsetLeft - (s.clientWidth - att.offsetWidth) / 2);
  }
  const barra = el("nav", "barra"); barra.setAttribute("aria-label", "Sezioni");
  const icona = (d) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="${d}"/></svg>`;
  for (const [href, nome, d, attiva] of [["./", "Oggi", "M3 11l9-8 9 8v10H3z", corrente === "index"], ["screening.html", "Titoli", "M3 17l5-6 4 4 8-9", gruppo && gruppo[0] === "Titoli"],
    ["watchlist.html", "I miei", "M6 3h12v18l-6-4-6 4z", gruppo && gruppo[0] === "I miei"], ["notizie.html", "Mercato", "M4 5h16v14H4zM7 9h6M7 13h10M7 17h7", gruppo && gruppo[0] === "Mercato"]]) {
    const a = el("a"); a.href = href; a.innerHTML = icona(d) + nome; if (attiva) a.setAttribute("aria-current", "page"); barra.append(a);
  }
  const bm = el("button"); bm.type = "button"; bm.id = "apri-menu"; bm.innerHTML = icona("M4 6h16M4 12h16M4 18h16") + "Menu"; bm.setAttribute("aria-expanded", "false");
  bm.addEventListener("click", () => bm.setAttribute("aria-expanded", String(nav.classList.toggle("aperto"))));
  barra.append(bm); document.body.append(barra);
  // Telefono: filtri e moduli di inserimento partono chiusi, il contenuto si vede subito.
  const piega = (blocco, testo) => {
    const b = el("button", "apri", testo); b.type = "button"; b.setAttribute("aria-expanded", "false");
    b.addEventListener("click", () => b.setAttribute("aria-expanded", String(!blocco.classList.toggle("chiuso-mobile"))));
    blocco.classList.add("chiuso-mobile"); blocco.before(b);
  };
  for (const c of document.querySelectorAll(".controlli")) piega(c, "Filtri e ricerca");
  { const f = document.getElementById("f-add"), box = f && f.closest(".box"); if (box) piega(box, corrente === "watchlist" ? "Aggiungi un titolo" : "Aggiungi un trade"); }
  // Contatore degli allert non letti accanto alla voce «Allert» (l'ultimo visto sta nella memoria del browser; senza, nessun contatore).
  { const voce = [...nav.querySelectorAll("a")].find((x) => /allert\.html$/.test(x.getAttribute("href") || ""));
    if (voce) {
      let visto = null; try { visto = parseInt(localStorage.getItem("allert_visto"), 10); } catch (e) { visto = null; }
      fetch("/api/allert/nuovi" + (visto > 0 ? "?dopo=" + visto : ""), { credentials: "same-origin", cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (!j) return;
          if (!(visto > 0)) { try { localStorage.setItem("allert_visto", String(j.max)); } catch (e) { /* ignora */ } }
          const n = visto > 0 ? j.nuovi : 0, c = j.com_nuovi || 0;   // allert nuovi + commenti altrui non letti (questi ultimi salvati sul server)
          if ((n > 0 || c > 0) && corrente !== "allert") { const b = document.createElement("span"); b.className = "nb"; b.textContent = (n ? (n > 99 ? "99+" : String(n)) : "") + (c ? (n ? " · " : "") + "💬" + (c > 99 ? "99+" : String(c)) : ""); b.title = [n ? n + " allert non letti" : "", c ? c + " commenti non letti" : ""].filter(Boolean).join(" · "); voce.append(b); const miei = barra.querySelector('a[href="watchlist.html"]'); if (miei) miei.append(b.cloneNode(true)); }
        }).catch(() => {});
    } }
  // Pulsante «torna su»: compare dopo un po' di scorrimento, in basso a destra (tutte le pagine).
  { const b = document.createElement("button"); b.type = "button"; b.id = "su"; b.className = "su"; b.hidden = true; b.textContent = "↑"; b.title = "Torna su"; b.setAttribute("aria-label", "Torna in cima alla pagina");
    const ridotto = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    b.addEventListener("click", () => window.scrollTo({ top: 0, behavior: ridotto ? "auto" : "smooth" }));
    const agg = () => { b.hidden = window.scrollY < 400; };
    addEventListener("scroll", agg, { passive: true }); agg();
    (document.body || document.documentElement).append(b); }
  // Solo l'amministratore vede «Utenti» (richieste di accesso); «Proposte» è visibile a tutti; per gli altri le voci non esistono.
  fetch("/api/utenti/me", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((m) => {
    if (m && m.abilitato === false) { location.replace("richiedi.html"); return; }     // verificato da Access ma non ancora abilitato
    if (!m || !m.admin) return;
    const a = document.createElement("a"); a.href = "utenti.html"; a.textContent = "Utenti";
    if (corrente === "utenti") a.setAttribute("aria-current", "page");
    nav.append(el("p", "gr", "Amministrazione"), a);
  }).catch(() => {});
})();
