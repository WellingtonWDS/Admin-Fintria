// Tema da interface: automático (segue o sistema), claro ou escuro. A escolha fica no navegador;
// assets/boot/tema.js aplica a mesma regra antes da página carregar.
const CHAVE = "fintria.tema";
const sistema = window.matchMedia("(prefers-color-scheme: dark)");
const ouvintes = new Set();

export const TEMAS = [
  ["auto", "Automático"],
  ["claro", "Claro"],
  ["escuro", "Escuro"],
];
export const temaEscolhido = () => localStorage.getItem(CHAVE) || "auto";
export const temaEscuro = () => document.documentElement.dataset.theme === "dark";

function aplicar() {
  const t = temaEscolhido();
  document.documentElement.dataset.theme = t === "escuro" || (t === "auto" && sistema.matches) ? "dark" : "light";
  for (const f of ouvintes) f();
}

export function escolherTema(t) {
  if (t === "auto") localStorage.removeItem(CHAVE);
  else localStorage.setItem(CHAVE, t);
  aplicar();
}

// Alterna entre claro e escuro (botão do menu).
export const alternarTema = () => escolherTema(temaEscuro() ? "claro" : "escuro");
export function aoMudarTema(f) {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
}

sistema.addEventListener("change", aplicar);
aplicar();
