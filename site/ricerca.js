// «Ricerca notizie»: copia la domanda già pronta e apre Gemini (la ricerca la fa l'assistente, non il portale).
// A Gemini arrivano solo ticker, nome e data, quando l'utente incolla: mai livelli o dati di portafoglio.
window.Ricerca = (() => {
  const GEMINI = "https://gemini.google.com/app";
  const oggi = () => new Date().toLocaleDateString("it-IT", { timeZone: "Europe/Rome", day: "numeric", month: "long", year: "numeric" });
  const domanda = (ticker, nome) => `Oggi è il ${oggi()}. Cerca sul web le notizie su ${nome && nome !== ticker ? `${nome} (${ticker})` : `il titolo con ticker ${ticker} (formato Yahoo Finance)`} degli ultimi 7 giorni che possono muovere il titolo: guidance e trimestrali, giudizi e target degli analisti, acquisizioni, contratti, cause, regolatori, operazioni di insider, aumenti di capitale, buyback.
Per ognuna: data del FATTO (non dell'articolo), cosa è successo, perché conta per il prezzo, link completo. Indica se la fonte è ufficiale, stampa o indiscrezione. Escludi fatti vecchi ripubblicati, avvisi di studi legali e commenti generici. Non presentare come certo ciò che non lo è. Se non c'è nulla di rilevante, dillo.
Chiudi con i prossimi appuntamenti, segnalando le date non confermate. Rispondi in italiano, prima le cose che contano di più.`;
  // È un link vero: si apre senza blocco dei popup; la copia parte nello stesso tocco.
  function bottone(ticker, nome, classe) {
    const box = document.createElement("span"), a = document.createElement("a"), esito = document.createElement("span");
    a.className = classe || "link"; a.style.textDecoration = "none"; a.textContent = "🔎 Ricerca notizie"; a.href = GEMINI; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.title = "Copia la domanda e apre Gemini: incollala nella chat";
    esito.className = "muted"; esito.setAttribute("role", "status");
    const aMano = () => {
      const t = document.createElement("textarea"); t.readOnly = true; t.rows = 8; t.style.width = "100%"; t.value = domanda(ticker, nome);
      esito.textContent = " Copia non riuscita: seleziona il testo e copialo."; box.querySelector("textarea")?.remove(); box.append(t); t.select();
    };
    a.addEventListener("click", () => {
      try { navigator.clipboard.writeText(domanda(ticker, nome)).then(() => { box.querySelector("textarea")?.remove(); esito.textContent = " Domanda copiata: incollala in Gemini."; }, aMano); }
      catch (e) { aMano(); }
    });
    box.append(a, esito); return box;
  }
  return { domanda, bottone };
})();
