// Peças de interface comuns aos módulos (barra de salvar, indicadores, caixa de erro).
import { formatDateTime, h } from "../dom.js";

// Barra com o estado das alterações e os botões de salvar/descartar. Fica fixa no rodapé só
// enquanto há alteração por salvar.
export function barraSalvar({ podeEditar, aoSalvar, aoDescartar, info }) {
  const estado = h("span", { class: "save-state" });
  const salvar = h("button", { class: "btn btn-primary", type: "button" }, "Salvar");
  const descartar = h("button", { class: "btn", type: "button" }, "Descartar alterações");
  const barra = h("div", { class: "save-bar" }, h("div", { class: "save-info" }, estado, h("span", { class: "muted small" }, info)), podeEditar ? h("div", { class: "row" }, descartar, salvar) : null);
  let sujo = false;
  const marcar = (v) => {
    sujo = v;
    estado.textContent = !podeEditar ? "Somente leitura" : v ? "Alterações não salvas" : "Tudo salvo";
    estado.className = `save-state ${v ? "dirty" : ""}`;
    // Sem alteração, a barra deixa de ficar fixa: vai para o fim da página e não cobre o formulário.
    barra.classList.toggle("limpa", !v);
    salvar.disabled = !v;
    descartar.disabled = !v;
  };
  salvar.addEventListener("click", async () => {
    salvar.disabled = true;
    salvar.textContent = "Salvando…";
    try {
      await aoSalvar();
    } finally {
      salvar.textContent = "Salvar";
      salvar.disabled = !sujo;
    }
  });
  descartar.addEventListener("click", () => {
    if (confirm("Descartar as alterações feitas desde o último salvamento?")) aoDescartar();
  });
  marcar(false);
  return { barra, marcar, sujo: () => sujo };
}

export const infoAtualizacao = (quem, quando) => (quando ? `Última alteração: ${formatDateTime(quando)}${quem ? ` por ${quem}` : ""}` : "");

export function indicador(rotulo, valor, dica, destaque) {
  return h("div", { class: `kpi${destaque ? " kpi-strong" : ""}` }, h("span", {}, rotulo), h("strong", {}, valor), dica ? h("small", {}, dica) : null);
}

export function erroBox() {
  const el = h("div", { class: "alert alert-error", role: "alert", hidden: true });
  return {
    el,
    mostrar(msg) {
      el.textContent = msg;
      el.hidden = false;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
    },
    limpar: () => (el.hidden = true),
  };
}

export const clonar = (v) => structuredClone(v);
