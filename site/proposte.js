// Proposte (lettura per tutti gli abilitati, gestione dell'elenco solo amministratore): breve, medio e lungo dal giro giornaliero salvato in D1.
(() => {
  const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (x) => (typeof x === "number" ? x.toLocaleString("it-IT", { maximumFractionDigits: 2 }) : "n.d.");
  const data = (d) => (d ? d.split("-").reverse().join("/") : "");
  const NOMI = { caduta: "caduta", volumi: "volumi", sconto: "sconto", forza: "forza", conti: "conti", prezzo: "prezzo" };
  const criteri = (c) => Object.entries(NOMI).map(([k, n]) => `${c?.[k] === true ? "✓" : c?.[k] === false ? "✗" : "?"} ${n}`).join(" · ");
  const LIVELLI = { breve: "Breve", medio: "Medio", core: "Lungo" };
  const nome = (r) => `<b class="tk" data-scheda="${esc(r.ticker)}">${esc(r.ticker)}</b> <span class="muted">${esc(r.nome)}</span>`;
  const punti = (r) => (r.origine === "candelona" ? "candelona" : window.Segni ? window.Segni.punti(r.punti) : `${r.punti}/6`);
  const prezzo = (r) => `${num(r.prezzo)} ${esc(r.valuta)}`;
  const SEGNALI = ["Titolo", "Segnale", "Stato", "Avviso del", "Prezzo", "Da ATH", "Entrata", "Stop", "Obiettivo", "R/R", "Note"];
  const calo = (x) => (typeof x === "number" ? (x ? `-${num(x)}%` : "0%") : "n.d.");
  const rigaSegnale = (r) => [nome(r), punti(r), esc(r.stato) + (typeof r.sedute === "number" ? ` (seduta ${r.sedute + 1})` : ""), data(r.avviso_del),
    prezzo(r), calo(r.dal_ath), num(r.entrata), num(r.stop), num(r.obiettivo), num(r.rr), esc((r.avvisi || []).join("; "))];
  const CORE = ["Titolo", "Punti", "Stato", "Prezzo", "Dal max 52 sett.", "Tranche 1 / 2 / 3", "Media 200g", "Criteri", "Avvisi"];
  const rigaCore = (r) => [nome(r), punti(r), esc(r.stato) + (r.zona ? ` (zona ${r.zona})` : ""), prezzo(r),
    typeof r.calo === "number" ? `-${num(r.calo)}%` : "n.d.", (r.livelli || []).map(num).join(" / "), num(r.sma200),
    esc(criteri(r.criteri)), esc((r.avvisi || []).join("; "))];
  // ordine di lettura: stato, punteggio (candelona = 5), poi avviso più recente (lungo: calo maggiore)
  const ORDINE = { proposta: 0, valida: 1, "da confermare": 2, attesa: 3, "nuova quotazione": 4, "fuori zona": 5 };
  const peso = (r) => (r.origine === "candelona" ? 5 : r.punti);
  const ordina = (l) => [...l].sort((a, b) => ORDINE[a.stato] - ORDINE[b.stato] || peso(b) - peso(a)
    || String(b.avviso_del || "").localeCompare(String(a.avviso_del || "")) || (b.calo || 0) - (a.calo || 0));
  const QUANTI = 10;
  const VALIDI = ["proposta", "valida"], IN_ZONA = ["proposta", "valida", "attesa"];
  function scelta(id, etichetta, voci) {
    const et = document.createElement("label"); et.className = "muted"; et.textContent = `${etichetta}: `; et.style.marginRight = "14px";
    const sel = document.createElement("select"); sel.id = id;
    for (const [v, n] of voci) sel.add(new Option(n, v));
    et.append(sel); return [et, sel];
  }
  // «Mostra» (di partenza i 10 migliori tra i validi) e filtro per punteggio; le candelone non hanno punteggio e hanno la loro voce
  function conFiltro(id, testa, righe, rigaHtml, vuoto, candelone, validi = VALIDI) {
    const box = document.getElementById(id).closest(".tabella-wrap");
    const [etM, mostra] = scelta("m-" + id, "Mostra", [["top", `migliori ${QUANTI}`], ["validi", "tutti i validi"], ["tutti", "tutti"]]);
    const [etP, punteggio] = scelta("f-" + id, "Punteggio", [["0", "tutti"], ["6", "6"], ["5", "5 o più"], ["4", "4 o più"], ["3", "3 o più"], ...(candelone ? [["c", "candelone"]] : [])]);
    const conta = document.createElement("span"); conta.className = "muted"; conta.id = "n-" + id;
    const barra = document.createElement("div"); barra.style.margin = "0 0 8px"; barra.append(etM, etP, conta); box.before(barra);
    const disegna = () => {
      const v = punteggio.value;
      let l = righe.filter((r) => (v === "0" ? true : v === "c" ? r.origine === "candelona" : r.origine !== "candelona" && r.punti >= Number(v)));
      if (mostra.value !== "tutti") l = l.filter((r) => validi.includes(r.stato));
      if (mostra.value === "top") l = l.slice(0, QUANTI);
      conta.textContent = righe.length ? `${l.length} di ${righe.length} titoli` : "";
      tabella(id, testa, l.map(rigaHtml), !righe.length ? vuoto : "Nessun titolo valido con queste scelte: prova «Mostra: tutti».");
    };
    mostra.addEventListener("change", disegna); punteggio.addEventListener("change", disegna); disegna();
  }
  // dati e linee della proposta nella finestra del titolo (usati da scheda.js)
  function extraScheda(righe, admin) {
    const out = {};
    for (const r of righe) {
      const x = out[r.ticker] || (out[r.ticker] = { titolo: "Proposta", righe: [], linee: [], riassunto: admin });
      if (r.livello === "core") {
        x.righe.push(`Lungo: ${r.punti}/6, ${r.stato}. ${criteri(r.criteri)}`);
        x.righe.push(`Tranche: ${(r.livelli || []).map(num).join(" / ")}. P/E atteso ${num(r.pe_atteso)}.`);
        x.notizie = r.notizie;
        (r.livelli || []).forEach((p, i) => x.linee.push([`tranche ${i + 1}`, p, "--ambra"]));
      } else {
        x.righe.push(`${LIVELLI[r.livello]}: ${r.stato}. Entrata ${num(r.entrata)}, stop ${num(r.stop)}, obiettivo ${num(r.obiettivo)}, R/R ${num(r.rr)}.`);
        x.notizie = r.notizie;
        x.linee.push(["entrata", r.entrata, "--accento"], ["stop", r.stop, "--rosso"], ["obiettivo", r.obiettivo, "--verde"]);
      }
    }
    return out;
  }
  function tabella(id, testa, righe, vuoto) {
    document.getElementById(id).innerHTML = `<thead><tr>${testa.map((t) => `<th>${t}</th>`).join("")}</tr></thead><tbody>${righe.length
      ? righe.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")
      : `<tr><td colspan="${testa.length}" class="muted">${vuoto}</td></tr>`}</tbody>`;
  }
  const perc = (x) => (typeof x === "number" ? `${x > 0 ? "+" : ""}${num(x)}%` : "—");
  function esiti(e) {
    const nota = document.getElementById("esiti-nota"), vuota = document.getElementById("tab-esiti").closest(".tabella-wrap");
    if (!e) { nota.textContent = "Il primo calcolo degli esiti non è ancora stato eseguito. Si aggiorna il sabato."; vuota.hidden = true; return; }
    const voci = [["Breve", e.breve, `${e.breve.sedute} sedute al massimo`], ["Medio", e.medio, `${e.medio.sedute} sedute al massimo`],
      ...e.core.map((r) => ["Lungo", r, `dopo ${r.sedute} sedute`])];
    const maturi = e.giorni >= e.giorni_minimi && voci.slice(0, 2).every(([, r]) => r.n >= e.casi_minimi);
    nota.innerHTML = `${maturi ? "" : `<b>Ancora troppo pochi casi per un giudizio</b> (servono ${e.giorni_minimi} giorni e ${e.casi_minimi} casi chiusi per livello). `}Proposte dal ${data(e.dal) || "—"}, calcolo del ${data(e.calcolato)}. Contano solo i titoli segnati «proposta» (al massimo 5 al giorno per livello; 3 fino al 31/12/2026). Rendimento medio per proposta al netto dei costi; «Vantaggio» = differenza rispetto ai titoli degli indici negli stessi giorni con la stessa regola. Risultati passati, non una previsione.`;
    tabella("tab-esiti", ["Livello", "Misura", "Casi chiusi", "In corso", "Rendimento medio", "Confronto", "Vantaggio", "In guadagno"],
      voci.map(([l, r, m]) => [l, m, num(r.n), num(r.in_corso), perc(r.medio), perc(r.confronto), perc(r.vantaggio), r.n ? `${r.positivi}%` : "—"]), "");
  }
  // riepilogo dei segnali dello scanner (rotture di base), inviato dalla repo privata: solo numeri, solo amministratore
  function scanner(s) {
    document.getElementById("scanner").hidden = !s;
    if (!s) return;
    document.getElementById("scanner-nota").textContent = `Segnali dal ${data(s.dal) || "—"}, calcolo del ${data(s.calcolato)}. Confronto solo indicativo: durata fino a ${s.sedute} sedute, nessun confronto con gli indici, e i casi contano appena chiusi (all'inizio pesano di più gli stop). Rendimento al netto dei costi; R al lordo.`;
    tabella("tab-scanner", ["Registrati", "In attesa", "Aperti", "Casi chiusi", "Rendimento medio", "In guadagno", "Media R", "Somma R"],
      [[num(s.registrati), num(s.in_attesa), num(s.aperti), num(s.chiusi), perc(s.rendimento_medio), s.chiusi ? `${s.positivi}%` : "—", s.chiusi ? num(s.media_r) : "—", s.chiusi ? num(s.somma_r) : "—"]], "");
  }
  const sotto = document.getElementById("sottotitolo");
  const esito = document.getElementById("esito");
  async function universo(ticker, azione) {
    esito.textContent = "Salvo…";
    try {
      const r = await fetch("/api/proposte/universo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticker, azione }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.errore || `errore ${r.status}`);
      esito.textContent = `${j.ticker}: ${azione === "togli" ? "tolto" : "aggiunto"}, vale dal giro successivo.`;
      const box = document.getElementById("aggiunti");
      box.querySelector(`[data-togli="${j.ticker}"]`)?.remove();
      if (azione === "aggiungi") box.append(bottoneTogli(j.ticker));
    } catch (e) { esito.textContent = "❌ " + e.message; }
  }
  function bottoneTogli(t) {
    const b = document.createElement("button"); b.type = "button"; b.className = "az"; b.dataset.togli = t; b.textContent = `${t} ✕`;
    b.addEventListener("click", () => universo(t, "togli")); return b;
  }
  document.getElementById("form-titolo").addEventListener("submit", (e) => { e.preventDefault(); universo(document.getElementById("nuovo-titolo").value.trim().toUpperCase(), "aggiungi"); });
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-aggiungi]"); if (b) { b.disabled = true; universo(b.dataset.aggiungi, "aggiungi"); } });
  fetch("/api/proposte", { cache: "no-store" })
    .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.errore || `errore ${r.status}`); return j; })
    .then((d) => {
      sotto.textContent = d.data ? `Giro del ${data(d.data)}` : "Nessun giro ancora eseguito.";
      esiti(d.esiti);
      scanner(d.scanner);
      window.SchedaExtra = extraScheda(d.righe, d.admin === true);
      document.getElementById("gestione").hidden = d.admin !== true;
      const di = (l) => ordina(d.righe.filter((r) => r.livello === l));
      conFiltro("tab-breve", SEGNALI, di("breve"), rigaSegnale, "Nessuna proposta: nessun avviso valido.", true);
      conFiltro("tab-medio", SEGNALI, di("medio"), rigaSegnale, "Nessuna proposta: nessun avviso valido.", false);
      conFiltro("tab-core", CORE, di("core"), rigaCore, "Nessun dato.", false, IN_ZONA);
      document.getElementById("aggiunti").replaceChildren(...(d.aggiunti || []).map(bottoneTogli));
      tabella("tab-candidati", ["Simbolo", "Azienda", "Miliardi $", ""], (d.candidati || []).map((c) =>
        [`<b>${esc(c.ticker)}</b>`, esc(c.nome), num(c.capitalizzazione), `<button type="button" class="az" data-aggiungi="${esc(c.ticker)}">Aggiungi</button>`]), "La ricerca parte al prossimo giro.");
      tabella("tab-storico", ["Data", "Livello", "Titolo", "Punti", "Prezzo alla proposta"],
        d.storico.map((r) => [data(r.data), LIVELLI[r.livello] || esc(r.livello), nome(r), punti(r), prezzo(r)]), "Nessuna proposta finora.");
    })
    .catch((e) => { sotto.textContent = "Dati non disponibili: " + e.message; });
})();
