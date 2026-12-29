// Proposte core (solo amministratore): tre tabelle dal giro giornaliero salvato in D1.
(() => {
  const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (x) => (typeof x === "number" ? x.toLocaleString("it-IT", { maximumFractionDigits: 2 }) : "n.d.");
  const data = (d) => (d ? d.split("-").reverse().join("/") : "");
  const NOMI = { caduta: "caduta", volumi: "volumi", sconto: "sconto", forza: "forza", conti: "conti", prezzo: "prezzo" };
  const criteri = (c) => Object.entries(NOMI).map(([k, n]) => `${c?.[k] === true ? "✓" : c?.[k] === false ? "✗" : "?"} ${n}`).join(" · ");
  const TESTA = ["Titolo", "Punti", "Stato", "Prezzo", "Dal massimo", "Tranche 1 / 2 / 3", "Media 200g", "Criteri", "Avvisi"];
  const riga = (r) => [
    `<b>${esc(r.nome)}</b> <span class="muted">${esc(r.ticker)}</span>`,
    window.Segni ? window.Segni.punti(r.punti) : `${r.punti}/6`,
    esc(r.stato) + (r.zona ? ` (zona ${r.zona})` : ""),
    `${num(r.prezzo)} ${esc(r.valuta)}`,
    typeof r.calo === "number" ? `-${num(r.calo)}%` : "n.d.",
    (r.livelli || []).map(num).join(" / "),
    num(r.sma200),
    esc(criteri(r.criteri)),
    esc((r.avvisi || []).join("; ")),
  ];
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
      tabella("tab-oggi", TESTA, d.righe.filter((r) => r.stato === "proposta").map(riga), "Nessuna proposta valida.");
      tabella("tab", TESTA, d.righe.map(riga), "Nessun dato.");
      tabella("tab-storico", ["Data", "Titolo", "Punti", "Prezzo alla proposta"],
        d.storico.map((r) => [data(r.data), `<b>${esc(r.nome)}</b> <span class="muted">${esc(r.ticker)}</span>`, `${r.punti}/6`, `${num(r.prezzo)} ${esc(r.valuta)}`]), "Nessuna proposta finora.");
    })
    .catch((e) => { sotto.textContent = "Dati non disponibili: " + e.message; });
})();
