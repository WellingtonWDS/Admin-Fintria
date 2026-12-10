// Aplica o tema (claro/escuro) antes da página aparecer, para não piscar.
// Preferência em localStorage "fintria.tema": auto (segue o sistema), claro ou escuro.
(function () {
  try {
    var t = localStorage.getItem("fintria.tema") || "auto";
    var escuro = t === "escuro" || (t === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = escuro ? "dark" : "light";
  } catch (e) {}
})();
