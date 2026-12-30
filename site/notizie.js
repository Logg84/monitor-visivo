// Tab Notizie: legge site/data/notizie/index.json e l'edizione scelta. Solo presentazione.
(() => {
  const box = document.getElementById("nz-contenuto");
  const sel = document.getElementById("nz-edizione");
  const gen = document.getElementById("nz-generato");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const fonte = (f) => f ? `<p class="nz-fonte">${esc(f.tipo || "")} · ${esc(f.data || "")} · <a href="${esc(f.url || "#")}" target="_blank" rel="noopener">${esc(f.nome || "fonte")}</a></p>` : "";
  const parere = (p) => {
    if (!p) return "";
    const cls = p.inclinazione === "favorevole" ? "nz-fav" : p.inclinazione === "contraria" ? "nz-con" : "nz-neu";
    const riga = (k, v) => v ? `<p><b>${k}:</b> ${esc(v)}</p>` : "";
    return `<div class="nz-parere"><p><span class="nz-badge ${cls}">Parere ${esc(p.inclinazione || "neutra")} · ${esc(p.forza || "")}</span>${p.orizzonte ? ` <span class="nz-badge">${esc(p.orizzonte)}</span>` : ""}</p>`
      + riga("Causa", p.causa) + riga("Conseguenza probabile", p.conseguenza)
      + riga("Scenario contrario", p.scenario_contrario) + riga("Cosa smentirebbe la lettura", p.smentita) + `</div>`;
  };
  const card = (x, spunto) => `<article class="nz-card"><div class="nz-testa"><span class="nz-ticker">${esc(x.ticker || "")}</span>`
    + (x.stato_portale ? `<span class="nz-badge">${esc(x.stato_portale)}</span>` : "")
    + (spunto ? `<span class="nz-badge">fuori portale · solo osservazione</span>` : "") + `</div>`
    + `<p>${esc(x.notizia || x.motivo || "")}</p>` + fonte(x.fonte) + parere(x.parere)
    + (x.rischio ? `<p><b>Rischio:</b> ${esc(x.rischio)}</p>` : "") + `</article>`;
  async function carica(data) {
    box.innerHTML = `<p class="muted">Caricamento…</p>`;
    try {
      const r = await fetch(`data/notizie/${data}.json`, { cache: "no-store" });
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      gen.textContent = d.generato_il ? ` · generata ${new Date(d.generato_il).toLocaleString("it-IT")}` : "";
      let h = "";
      if (d.macro?.length) h += `<h2 class="nz-sec">Macro</h2>` + d.macro.map((m) => `<article class="nz-card"><p>${esc(m.testo)}</p>${fonte(m.fonte)}${parere(m.parere)}</article>`).join("");
      if (d.osservati?.length) h += `<h2 class="nz-sec">Titoli sotto osservazione</h2>` + d.osservati.map((x) => card(x, false)).join("");
      if (d.spunti_fuori_portale?.length) h += `<h2 class="nz-sec">Spunti fuori portale</h2><p class="muted">Solo osservazione: nessun livello e nessuno stato finché il titolo non entra nel portale.</p>` + d.spunti_fuori_portale.map((x) => card(x, true)).join("");
      if (d.avvertenza) h += `<p class="muted">${esc(d.avvertenza)}</p>`;
      box.innerHTML = h || `<p class="muted">Nessuna novità materiale in questa edizione.</p>`;
    } catch (e) { box.innerHTML = `<p class="muted">Edizione non disponibile (${esc(e.message)}).</p>`; }
  }
  fetch("data/notizie/index.json", { cache: "no-store" }).then((r) => r.json()).then((idx) => {
    const date = (idx.edizioni || []).map((e) => e.data || e).filter(Boolean);
    sel.innerHTML = date.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("");
    sel.addEventListener("change", () => carica(sel.value));
    if (date.length) carica(date[0]); else box.innerHTML = `<p class="muted">Nessuna edizione pubblicata.</p>`;
  }).catch(() => { box.innerHTML = `<p class="muted">Archivio notizie non ancora disponibile.</p>`; });
})();
