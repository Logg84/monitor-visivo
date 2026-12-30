// Tab Notizie: legge data/notizie/index.json e l'edizione scelta. Filtro per categoria, default Tutte.
(() => {
  const box = document.getElementById("nz-contenuto");
  const sel = document.getElementById("nz-edizione");
  const gen = document.getElementById("nz-generato");
  const filtri = document.getElementById("nz-filtri");
  const CATS = [["tutte","Tutte"],["breve","Breve"],["medio","Medio"],["lungo","Lungo"],["fuori_radar","Fuori radar"],["generico","Generico"]];
  let edizione = null, filtro = "tutte";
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
  const nomeCat = (c) => (CATS.find(([k]) => k === c) || [c, c])[1];
  const card = (x) => `<article class="nz-card"><div class="nz-testa"><span class="nz-ticker">${esc(x.ticker || "Mercato")}</span>`
    + (x.categorie || []).map((c) => `<span class="nz-badge nz-cat-${esc(c)}">${esc(nomeCat(c))}</span>`).join("")
    + (x.stato_portale ? `<span class="nz-badge">${esc(x.stato_portale)}</span>` : "") + `</div>`
    + `<p>${esc(x.notizia || x.motivo || x.testo || "")}</p>` + fonte(x.fonte) + parere(x.parere)
    + (x.rischio ? `<p><b>Rischio:</b> ${esc(x.rischio)}</p>` : "") + `</article>`;
  function voci(d) {
    const macro = (d.macro || []).map((x) => ({...x, categorie: x.categorie || ["generico"]}));
    const oss = (d.osservati || []).map((x) => ({...x, categorie: x.categorie || ["generico"]}));
    const spunti = (d.spunti_fuori_portale || []).map((x) => ({...x, categorie: x.categorie || ["fuori_radar"]}));
    return [...macro, ...oss, ...spunti];
  }
  function render() {
    if (!edizione) return;
    const tutte = voci(edizione);
    filtri.innerHTML = CATS.map(([k, n]) => {
      const c = k === "tutte" ? tutte.length : tutte.filter((x) => x.categorie.includes(k)).length;
      return `<button type="button" data-cat="${k}" aria-pressed="${filtro === k}">${n} (${c})</button>`;
    }).join("");
    filtri.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { filtro = b.dataset.cat; render(); }));
    // Un titolo in più categorie compare in ognuna; in "Tutte" una volta sola.
    const mostrate = filtro === "tutte" ? tutte : tutte.filter((x) => x.categorie.includes(filtro));
    let h = mostrate.map(card).join("");
    if (edizione.avvertenza) h += `<p class="muted">${esc(edizione.avvertenza)}</p>`;
    box.innerHTML = h || `<p class="muted">Nessuna segnalazione in questa categoria.</p>`;
  }
  async function carica(data) {
    box.innerHTML = `<p class="muted">Caricamento…</p>`;
    try {
      const r = await fetch(`data/notizie/${data}.json`, { cache: "no-store" });
      if (!r.ok) throw new Error(r.status);
      edizione = await r.json(); filtro = "tutte";
      gen.textContent = edizione.generato_il ? ` · generata ${new Date(edizione.generato_il).toLocaleString("it-IT")}` : "";
      render();
    } catch (e) { box.innerHTML = `<p class="muted">Edizione non disponibile (${esc(e.message)}).</p>`; }
  }
  fetch("data/notizie/index.json", { cache: "no-store" }).then((r) => r.json()).then((idx) => {
    const date = (idx.edizioni || []).map((e) => e.data || e).filter(Boolean);
    sel.innerHTML = date.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("");
    sel.addEventListener("change", () => carica(sel.value));
    if (date.length) carica(date[0]); else box.innerHTML = `<p class="muted">Nessuna edizione pubblicata.</p>`;
  }).catch(() => { box.innerHTML = `<p class="muted">Archivio notizie non ancora disponibile.</p>`; });
})();
