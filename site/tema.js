// Tema chiaro/scuro, unico per tutte le pagine. Va in <head> (senza defer) per evitare il lampo di colore.
// Senza scelta dell'utente vale il tema del sistema; la scelta si salva nel browser (localStorage «tema»: chiaro | scuro).
(() => {
  const radice = document.documentElement;
  const leggi = () => { try { const v = localStorage.getItem("tema"); return v === "chiaro" || v === "scuro" ? v : null; } catch (e) { return null; } };
  const sistema = () => (window.matchMedia && matchMedia("(prefers-color-scheme: light)").matches ? "chiaro" : "scuro");
  const attuale = () => leggi() || sistema();
  const applica = () => { const v = leggi(); if (v) radice.dataset.tema = v; else delete radice.dataset.tema; };
  applica();
  window.Tema = { attuale, imposta(v) {
    try { localStorage.setItem("tema", v); } catch (e) { /* senza memoria vale per questa pagina */ }
    radice.dataset.tema = v; aggiorna();
    window.dispatchEvent(new CustomEvent("tema-cambiato", { detail: v }));   // i grafici si ridisegnano con i nuovi colori
  } };
  let bottone = null;
  function aggiorna() {
    if (!bottone) return;
    const chiaro = attuale() === "chiaro";
    bottone.textContent = chiaro ? "🌙" : "☀️";
    bottone.title = chiaro ? "Passa al tema scuro" : "Passa al tema chiaro";
    bottone.setAttribute("aria-label", bottone.title);
  }
  function monta() {
    if (bottone || !document.body) return;
    bottone = document.createElement("button"); bottone.type = "button"; bottone.id = "tema"; bottone.className = "tema";
    bottone.addEventListener("click", () => window.Tema.imposta(attuale() === "chiaro" ? "scuro" : "chiaro"));
    document.body.append(bottone); aggiorna();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", monta); else monta();
  if (window.matchMedia) { const m = matchMedia("(prefers-color-scheme: light)"), f = () => { if (!leggi()) { aggiorna(); window.dispatchEvent(new CustomEvent("tema-cambiato", { detail: sistema() })); } };
    if (m.addEventListener) m.addEventListener("change", f); }
  addEventListener("storage", (e) => { if (e.key === "tema") { applica(); aggiorna(); window.dispatchEvent(new CustomEvent("tema-cambiato", { detail: attuale() })); } });   // altra scheda del browser
})();
