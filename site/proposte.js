// Proposte (solo amministratore): breve, medio e lungo dal giro giornaliero salvato in D1.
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
  const SEGNALI = ["Titolo", "Segnale", "Stato", "Avviso del", "Prezzo", "Entrata", "Stop", "Obiettivo", "R/R", "Note"];
  const rigaSegnale = (r) => [nome(r), punti(r), esc(r.stato) + (r.sedute_restanti ? ` (${r.sedute_restanti} sedute)` : ""), data(r.avviso_del),
    prezzo(r), num(r.entrata), num(r.stop), num(r.obiettivo), num(r.rr), esc((r.avvisi || []).join("; "))];
  const CORE = ["Titolo", "Punti", "Stato", "Prezzo", "Dal massimo", "Tranche 1 / 2 / 3", "Media 200g", "Criteri", "Avvisi"];
  const rigaCore = (r) => [nome(r), punti(r), esc(r.stato) + (r.zona ? ` (zona ${r.zona})` : ""), prezzo(r),
    typeof r.calo === "number" ? `-${num(r.calo)}%` : "n.d.", (r.livelli || []).map(num).join(" / "), num(r.sma200),
    esc(criteri(r.criteri)), esc((r.avvisi || []).join("; "))];
  const ORDINE = { proposta: 0, valida: 1, "da confermare": 2, attesa: 3, "fuori zona": 4 };
  const ordina = (l) => [...l].sort((a, b) => ORDINE[a.stato] - ORDINE[b.stato] || b.punti - a.punti);
  // dati e linee della proposta nella finestra del titolo (usati da scheda.js)
  function extraScheda(righe) {
    const out = {};
    for (const r of righe) {
      const x = out[r.ticker] || (out[r.ticker] = { titolo: "Proposta", righe: [], linee: [] });
      if (r.livello === "core") {
        x.righe.push(`Lungo: ${r.punti}/6, ${r.stato}. ${criteri(r.criteri)}`);
        x.righe.push(`Tranche: ${(r.livelli || []).map(num).join(" / ")}. P/E atteso ${num(r.pe_atteso)}.`);
        (r.livelli || []).forEach((p, i) => x.linee.push([`tranche ${i + 1}`, p, "--ambra"]));
      } else {
        x.righe.push(`${LIVELLI[r.livello]}: ${r.stato}. Entrata ${num(r.entrata)}, stop ${num(r.stop)}, obiettivo ${num(r.obiettivo)}, R/R ${num(r.rr)}.`);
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
  const sotto = document.getElementById("sottotitolo");
  fetch("/api/proposte", { cache: "no-store" })
    .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.errore || `errore ${r.status}`); return j; })
    .then((d) => {
      sotto.textContent = d.data ? `Giro del ${data(d.data)}` : "Nessun giro ancora eseguito.";
      window.SchedaExtra = extraScheda(d.righe);
      const di = (l) => ordina(d.righe.filter((r) => r.livello === l));
      tabella("tab-breve", SEGNALI, di("breve").map(rigaSegnale), "Nessuna proposta: nessun avviso valido.");
      tabella("tab-medio", SEGNALI, di("medio").map(rigaSegnale), "Nessuna proposta: nessun avviso valido.");
      tabella("tab-core", CORE, di("core").map(rigaCore), "Nessun dato.");
      tabella("tab-storico", ["Data", "Livello", "Titolo", "Punti", "Prezzo alla proposta"],
        d.storico.map((r) => [data(r.data), LIVELLI[r.livello] || esc(r.livello), nome(r), punti(r), prezzo(r)]), "Nessuna proposta finora.");
    })
    .catch((e) => { sotto.textContent = "Dati non disponibili: " + e.message; });
})();
