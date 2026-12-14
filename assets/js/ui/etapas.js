// Formulário em etapas: cabeçalho numerado (clicável), uma etapa visível por vez e botões
// Voltar / Próximo. Todas as etapas ficam na página (só escondidas), então nada se perde ao
// trocar de etapa e a barra de salvar continua valendo para tudo.
import { h } from "../dom.js";

// passos: [{ titulo, el, aoEntrar? }]
export function etapas(passos, { inicial = 0 } = {}) {
  let atual = -1;
  const cabecalho = h("ol", { class: "steps" });
  const voltar = h("button", { class: "btn", type: "button", onclick: () => ir(atual - 1) }, "‹ Voltar");
  const proximo = h("button", { class: "btn btn-primary", type: "button", onclick: () => ir(atual + 1) });
  const raiz = h("div", { class: "steps-wrap" }, cabecalho, ...passos.map((p) => p.el), h("div", { class: "steps-nav" }, voltar, proximo));

  function ir(n, rolar = true) {
    atual = Math.max(0, Math.min(passos.length - 1, n));
    cabecalho.replaceChildren(
      ...passos.map((p, i) =>
        h(
          "li",
          { class: i === atual ? "atual" : i < atual ? "feito" : null },
          h(
            "button",
            { type: "button", "aria-current": i === atual ? "step" : null, onclick: () => ir(i) },
            h("span", { class: "steps-num" }, String(i + 1)),
            h("span", { class: "steps-titulo" }, p.titulo),
          ),
        ),
      ),
    );
    passos.forEach((p, i) => (p.el.hidden = i !== atual));
    voltar.hidden = atual === 0;
    proximo.hidden = atual === passos.length - 1;
    if (!proximo.hidden) proximo.textContent = `Próximo: ${passos[atual + 1].titulo} ›`;
    passos[atual].aoEntrar?.();
    if (rolar) {
      const topo = raiz.getBoundingClientRect().top;
      if (topo < 60 || topo > innerHeight) window.scrollBy({ top: topo - 72, behavior: "smooth" });
    }
  }
  ir(inicial, false);
  return { el: raiz, ir, atual: () => atual };
}
