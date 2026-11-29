(() => {
  "use strict";
  const { $, esc, api, erroreDi } = window.C;
  const TIPO = { segnale: "📈 Segnale", range: "🚀 Uscita range", retest: "🔁 Retest", regime: "🌐 Regime", settore: "🏭 Settore", evento: "📅 Evento", insider: "🕴️ Insider", altro: "🔔 Altro" };
  let ultimo = null, aperti = new Set();
  const quando = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? "" : d.toLocaleString("it-IT", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }); };
  // Link cliccabili solo http(s); il testo resta escapato.
  const testoLink = (t) => esc(t).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u.length > 60 ? u.slice(0, 57) + "…" : u}</a>`);
  const linkSicuro = (l) => (/^https:\/\/www\.tradingview\.com\//.test(l || "") ? l : "");
  const comm = (c) => `<div class="cm1"><b>${esc(c.nome)}</b><span class="quando">${esc(quando(c.creato))}</span>${c.eliminabile ? `<button type="button" data-del="${c.id}" title="Elimina il commento">🗑️</button>` : ""}<div class="testo">${esc(c.testo)}</div></div>`;
  const pct = (r) => `${r > 0 ? "+" : ""}${r.toFixed(2).replace(".", ",")}%`;
  const esiti = (a) => {
    if (!a.ticker) return "";
    const eta = (Date.now() - new Date(a.creato).getTime()) / 864e5;
    if (!a.esiti.length && eta < 6) return '<div class="al-esiti muted">Esito: disponibile dopo 5 sedute.</div>';
    const per = Object.fromEntries(a.esiti.map((e) => [e.giorni, e]));
    const voci = [5, 20, 60].map((g) => per[g] ? `<span title="barra del ${esc(per[g].data)}"><b class="${per[g].rend >= 0 ? "es-su" : "es-giu"}">${pct(per[g].rend)}</b> dopo ${g} sedute</span>` : `<span class="muted">${g} sedute: –</span>`);
    return `<div class="al-esiti">Esito del titolo: ${voci.join(" · ")}<div class="muted" style="font-size:12px">Rendimento semplice dal prezzo di riferimento dell'allert, senza costi né confronto con l'indice: informazione, non una previsione né un consiglio.</div></div>`;
  };
  const scheda = (a) => `<article class="al" data-id="${a.id}">
    <div class="al-testa"><span class="al-tipo t-${esc(a.tipo)}">${esc(TIPO[a.tipo] || TIPO.altro)}</span>${a.ticker ? `<span class="al-tk">${esc(a.ticker)}</span>` : ""}<span>${esc(quando(a.creato))}</span></div>
    <div class="al-testo">${testoLink(linkSicuro(a.link) ? a.testo.replace(/^📈 Grafico su TradingView:.*\n?/m, "").trim() : a.testo)}</div>
    ${linkSicuro(a.link) ? `<a class="al-tv btn sec" href="${esc(a.link)}" target="_blank" rel="noopener noreferrer">📈 Grafico su TradingView</a>` : ""}
    ${esiti(a)}
    <details class="al-com" data-id="${a.id}"${aperti.has(a.id) ? " open" : ""}><summary>💬 ${a.commenti.length ? a.commenti.length + (a.commenti.length === 1 ? " commento" : " commenti") : "Commenta"}</summary>
      ${a.commenti.map(comm).join("")}
      <form data-id="${a.id}"><textarea maxlength="500" placeholder="Scrivi un commento…" aria-label="Commento"></textarea><button class="az pri" type="submit">Invia</button></form>
    </details></article>`;
  const q = (extra) => { const p = new URLSearchParams({ limite: "30", ...extra }); if ($("f-q").value.trim()) p.set("q", $("f-q").value.trim()); if ($("f-tipo").value) p.set("tipo", $("f-tipo").value); return "/api/allert?" + p; };
  async function carica(altri) {
    if (!altri) for (const d of document.querySelectorAll("details.al-com[open]")) aperti.add(Number(d.dataset.id));
    const r = await api(q(altri && ultimo ? { prima: String(ultimo) } : {}));
    if (!r.ok) { $("sottotitolo").textContent = erroreDi(r); return; }
    const d = r.dati;
    $("lista").insertAdjacentHTML(altri ? "beforeend" : "afterbegin", "");
    if (!altri) $("lista").innerHTML = "";
    $("lista").insertAdjacentHTML("beforeend", d.allert.map(scheda).join(""));
    if (!altri && !d.allert.length) $("lista").innerHTML = '<p class="vuoto muted">Nessun allert con questi filtri.</p>';
    ultimo = d.ultimo_id; $("b-altri").hidden = !d.altri;
    if (!altri && !$("f-q").value.trim() && !$("f-tipo").value && d.allert.length) { try { localStorage.setItem("allert_visto", String(d.allert[0].id)); } catch (e) { /* senza memoria locale: nessun contatore */ } }
    $("sottotitolo").textContent = `Ultimi ${d.giorni} giorni · ${$("lista").querySelectorAll("article").length} allert mostrati`;
  }
  const esito = (t, tipo = "ok") => { $("esito").innerHTML = t ? `<div class="msg ${tipo}" role="status">${esc(t)}</div>` : ""; };
  $("lista").addEventListener("submit", async (ev) => {
    const f = ev.target.closest("form[data-id]"); if (!f) return; ev.preventDefault();
    const testo = f.querySelector("textarea").value.trim(); if (!testo) return;
    const id = Number(f.dataset.id), r = await api("/api/allert/commento", { allert_id: id, testo });
    if (!r.ok) { esito(erroreDi(r), "err"); return; }
    esito(""); aperti.add(id); await carica(false);
  });
  $("lista").addEventListener("click", async (ev) => {
    const b = ev.target.closest("button[data-del]"); if (!b) return;
    if (!confirm("Eliminare questo commento?")) return;
    const id = Number(b.closest("article").dataset.id), r = await api("/api/allert/commento/elimina", { id: Number(b.dataset.del) });
    if (!r.ok) { esito(erroreDi(r), "err"); return; }
    esito(""); aperti.add(id); await carica(false);
  });
  $("b-altri").addEventListener("click", () => carica(true));
  $("b-agg").addEventListener("click", () => carica(false));
  $("f-tipo").addEventListener("input", () => carica(false));
  let t; $("f-q").addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => carica(false), 350); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !document.querySelector("textarea:focus") && ![...document.querySelectorAll(".al textarea")].some((x) => x.value)) carica(false); });
  carica(false);
})();
