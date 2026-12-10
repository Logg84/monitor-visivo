(() => {
  "use strict";
  const { $, esc, api, erroreDi } = window.C;
  const TIPO = { segnale: "📈 Segnale", range: "🚀 Uscita range", retest: "🔁 Retest", regime: "🌐 Regime", settore: "🏭 Settore", evento: "📅 Evento", insider: "🕴️ Insider", altro: "🔔 Altro" };
  let ultimo = null, aperti = new Set(), vista = "allert";
  const quando = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? "" : d.toLocaleString("it-IT", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }); };
  // Link cliccabili solo http(s); il testo resta escapato.
  const testoLink = (t) => esc(t).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u.length > 60 ? u.slice(0, 57) + "…" : u}</a>`);
  const linkSicuro = (l) => (/^https:\/\/www\.tradingview\.com\//.test(l || "") ? l : "");
  const NUOVO = '<span class="nuovo">nuovo</span>';
  const comm = (c) => `<div class="cm1${c.nuovo ? " nu" : ""}"><b>${esc(c.nome)}</b>${c.nuovo ? NUOVO : ""}<span class="quando">${esc(quando(c.creato))}</span>${c.eliminabile ? `<button type="button" data-del="${c.id}" title="Elimina il commento">🗑️</button>` : ""}<div class="testo">${esc(c.testo)}</div></div>`;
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
    <details class="al-com" data-id="${a.id}"${aperti.has(a.id) ? " open" : ""}><summary>💬 ${a.commenti.length ? a.commenti.length + (a.commenti.length === 1 ? " commento" : " commenti") : "Commenta"}${a.nuovi_com ? ` <span class="nuovo">${a.nuovi_com} ${a.nuovi_com === 1 ? "nuovo" : "nuovi"}</span>` : ""}</summary>
      ${a.commenti.map(comm).join("")}
      <form data-id="${a.id}"><textarea maxlength="500" placeholder="Scrivi un commento…" aria-label="Commento"></textarea><button class="az pri" type="submit">Invia</button></form>
    </details></article>`;
  const q = (extra) => { const p = new URLSearchParams({ limite: "30", ...extra }); if ($("f-q").value.trim()) p.set("q", $("f-q").value.trim()); if ($("f-tipo").value) p.set("tipo", $("f-tipo").value); if ($("f-com").value) p.set("com", $("f-com").value); return "/api/allert?" + p; };
  const storicoRiga = (c) => `<article class="al" data-id="${c.allert_id}"><div class="st-rif">${esc(TIPO[c.tipo] || TIPO.altro)} ${c.ticker ? `<b>${esc(c.ticker)}</b> ` : ""}· allert del ${esc(quando(c.allert_creato))} — ${esc(c.allert_testo.replace(/\s+/g, " "))}</div>
    <div class="cm1${c.nuovo ? " nu" : ""}" style="border:0"><b>${esc(c.nome)}</b>${c.nuovo ? NUOVO : ""}<span class="quando">${esc(quando(c.creato))}</span><div class="testo">${esc(c.testo)}</div></div>
    <button class="az" type="button" data-vai="${c.allert_id}">Apri l'allert</button></article>`;
  async function caricaStorico(altri) {
    const p = new URLSearchParams({ limite: "30" }); if (altri && ultimo) p.set("prima", String(ultimo));
    if ($("f-q").value.trim()) p.set("q", $("f-q").value.trim()); if ($("f-nuovi").checked) p.set("nuovi", "1");
    const r = await api("/api/allert/commenti?" + p);
    if (!r.ok) { $("sottotitolo").textContent = erroreDi(r); return; }
    const d = r.dati; if (!altri) $("lista").innerHTML = "";
    $("lista").insertAdjacentHTML("beforeend", d.commenti.map(storicoRiga).join(""));
    if (!altri && !d.commenti.length) $("lista").innerHTML = '<p class="vuoto muted">Nessun commento con questi filtri.</p>';
    ultimo = d.ultimo_id; $("b-altri").hidden = !d.altri;
    $("sottotitolo").textContent = `Storico dei commenti · ultimi 90 giorni · ${$("lista").querySelectorAll("article").length} mostrati`;
    contatore();
  }
  async function contatore() {
    const r = await api("/api/allert/nuovi"); if (!r.ok) return;
    const n = r.dati.com_nuovi || 0, b = $("n-com"); b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n);
  }
  function mostra(v) {
    vista = v; ultimo = null;
    $("v-allert").setAttribute("aria-pressed", String(v === "allert")); $("v-storico").setAttribute("aria-pressed", String(v === "storico"));
    $("f-tipo").parentElement.hidden = $("l-com").hidden = v !== "allert"; $("l-nuovi").hidden = v !== "storico";
    (v === "allert" ? carica(false) : caricaStorico(false));
  }
  const ricarica = (altri) => (vista === "allert" ? carica(altri) : caricaStorico(altri));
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
    if (!altri && !$("f-q").value.trim() && !$("f-tipo").value && !$("f-com").value && d.allert.length) { try { localStorage.setItem("allert_visto", String(d.allert[0].id)); } catch (e) { /* senza memoria locale: nessun contatore */ } }
    $("sottotitolo").textContent = `Ultimi ${d.giorni} giorni · ${$("lista").querySelectorAll("article").length} allert mostrati`;
    contatore();
  }
  const esito = (t, tipo = "ok") => { $("esito").innerHTML = t ? `<div class="msg ${tipo}" role="status">${esc(t)}</div>` : ""; };
  $("lista").addEventListener("submit", async (ev) => {
    const f = ev.target.closest("form[data-id]"); if (!f) return; ev.preventDefault();
    const testo = f.querySelector("textarea").value.trim(); if (!testo) return;
    const id = Number(f.dataset.id), r = await api("/api/allert/commento", { allert_id: id, testo });
    if (!r.ok) { esito(erroreDi(r), "err"); return; }
    esito(""); aperti.add(id); await carica(false);
  });
  // Aprendo l'allert i suoi commenti risultano letti (salvato sul server: vale su ogni dispositivo).
  $("lista").addEventListener("toggle", async (ev) => {
    const d = ev.target; if (!d.matches || !d.matches("details.al-com") || !d.open || !d.querySelector(".nuovo")) return;
    const r = await api("/api/allert/letti", { allert_id: Number(d.dataset.id) });
    if (r.ok) { d.querySelectorAll(".nuovo").forEach((x) => x.remove()); d.querySelectorAll(".cm1.nu").forEach((x) => x.classList.remove("nu")); contatore(); }
  }, true);
  $("b-letti").addEventListener("click", async () => { const r = await api("/api/allert/letti", { tutti: true }); if (!r.ok) { esito(erroreDi(r), "err"); return; } esito(""); ricarica(false); });
  $("v-allert").addEventListener("click", () => mostra("allert")); $("v-storico").addEventListener("click", () => mostra("storico"));
  $("f-com").addEventListener("input", () => carica(false)); $("f-nuovi").addEventListener("input", () => caricaStorico(false));
  $("lista").addEventListener("click", async (ev) => {
    const v = ev.target.closest("button[data-vai]");
    if (v) { $("f-q").value = ""; $("f-tipo").value = ""; $("f-com").value = ""; aperti.add(Number(v.dataset.vai)); $("v-allert").click(); return; }
    const b = ev.target.closest("button[data-del]"); if (!b) return;
    if (!confirm("Eliminare questo commento?")) return;
    const id = Number(b.closest("article").dataset.id), r = await api("/api/allert/commento/elimina", { id: Number(b.dataset.del) });
    if (!r.ok) { esito(erroreDi(r), "err"); return; }
    esito(""); aperti.add(id); await carica(false);
  });
  $("b-altri").addEventListener("click", () => ricarica(true));
  $("b-agg").addEventListener("click", () => ricarica(false));
  $("f-tipo").addEventListener("input", () => carica(false));
  let t; $("f-q").addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => ricarica(false), 350); });
  document.addEventListener("visibilitychange", () => { if (vista === "allert" && !document.hidden && !document.querySelector("textarea:focus") && ![...document.querySelectorAll(".al textarea")].some((x) => x.value)) carica(false); });
  carica(false);
})();
