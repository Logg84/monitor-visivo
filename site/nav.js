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
  const GRUPPI = [["", [["./", "Oggi"]]],
    ["Titoli", [["basi.html", "Basi di accumulo"], ["screening.html", "Screening"], ["unificato.html", "Vista unificata"]]],
    ["I miei", [["watchlist.html", "Watchlist"], ["portafoglio.html", "Portafoglio"], ["condiviso.html", "Condiviso"], ["allert.html", "Allert"]]],
    ["Mercato", [["macro.html", "Regimi macro"], ["settori.html", "Settori"], ["strumenti.html", "Indici / Materie prime"], ["calendario.html", "Calendario"], ["insider.html", "Insider"]]],
    ["Analisi", [["report.html", "Report"], ["briefing.html", "Briefing LLM"], ["backtest.html", "Backtest"]]],
    ["Il mio accesso", [["profilo.html", "Profilo"]]]];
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
  for (const [href, nome, d, attiva] of [["./", "Oggi", "M3 11l9-8 9 8v10H3z", corrente === "index"], ["basi.html", "Titoli", "M3 17l5-6 4 4 8-9", gruppo && gruppo[0] === "Titoli"],
    ["watchlist.html", "I miei", "M6 3h12v18l-6-4-6 4z", gruppo && gruppo[0] === "I miei"]]) {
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
  // Solo l'amministratore vede «Utenti» (richieste di accesso); per gli altri la voce non esiste.
  fetch("/api/utenti/me", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((m) => {
    if (m && m.abilitato === false) { location.replace("richiedi.html"); return; }     // verificato da Access ma non ancora abilitato
    if (!m || !m.admin) return;
    const a = document.createElement("a"); a.href = "utenti.html"; a.textContent = "Utenti";
    if (corrente === "utenti") a.setAttribute("aria-current", "page");
    nav.append(a);
  }).catch(() => {});
})();
