import { MODULE_ICONS, accessLabel, h, icon } from "../dom.js";
import { renderAgenda } from "./agenda/index.js";
import { renderApoio } from "./apoio/index.js";
import { renderContratos } from "./contratos/index.js";
import { renderCrm } from "./crm/index.js";
import { renderEmpresas } from "./empresas/index.js";
import { renderPrecificacao } from "./precificacao/index.js";
import { renderPropostas } from "./propostas/index.js";
import { renderRentabilidade } from "./rentabilidade/index.js";
import { renderTarefas } from "./tarefas/index.js";

// Página de cada módulo. Enquanto o módulo não existe, mostra o aviso de construção.
// Quando um módulo for implementado, ele ganha o próprio arquivo e entra em MODULOS.
const MODULOS = {
  agenda: renderAgenda,
  apoio: renderApoio,
  contratos: renderContratos,
  crm: renderCrm,
  empresas: renderEmpresas,
  precificacao: renderPrecificacao,
  propostas: renderPropostas,
  rentabilidade: renderRentabilidade,
  tarefas: renderTarefas,
};

export async function renderModulo(ctx, modulo) {
  const { page } = ctx;
  page.append(
    h(
      "div",
      { class: "page-head" },
      h("div", {}, h("h1", {}, modulo.name), h("p", { class: "page-desc" }, modulo.description)),
      h("span", { class: "badge page-access" }, `Seu acesso: ${accessLabel(modulo.access)}`),
    ),
  );
  if (modulo.available && MODULOS[modulo.key]) return MODULOS[modulo.key](ctx, modulo);
  page.append(
    h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "empty" },
        h("div", { class: "icon" }, icon(MODULE_ICONS[modulo.key] || "tool")),
        h("h2", {}, "Módulo em construção"),
        h("p", {}, "Este módulo já está liberado para você e aparecerá aqui assim que for publicado."),
      ),
    ),
  );
}
