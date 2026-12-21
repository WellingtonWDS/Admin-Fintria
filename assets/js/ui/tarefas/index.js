// Módulo Tarefas. Cinco abas, do trabalho do dia à configuração:
//   Hoje           #/m/tarefas                     tarefas do dia e atrasadas, agrupadas por empresa
//   Empresas       #/m/tarefas/empresas            painel das empresas
//                  #/m/tarefas/comunicacoes        e-mails recebidos de todas as empresas
//                  #/m/tarefas/empresa/<id>[/<aba>] empresa: tarefas, rotinas, checklist, implantação, e-mails, calendário
//   Tempo          #/m/tarefas/fechar[/<data>]     fechar o dia (lançar o tempo que faltou)
//                  #/m/tarefas/tempo               registros e relatórios de tempo
//                  #/m/tarefas/capacidade[/<mês>]  capacidade da equipe (gestores; Fase 17)
//   Relatórios     #/m/tarefas/relatorios          prazos, reaberturas e checklists
//                  #/m/tarefas/relatorio-cliente[/<mês>[/<id>]]  relatório mensal ao cliente (Fase 16)
//   Configurações  #/m/tarefas/config              tarefas padrão, checklist padrão, feriados, regras
// Endereço antigo mantido: #/m/tarefas/rotinas/<id> abre a aba Rotinas da empresa.
import { anexar, h } from "../../dom.js";
import { renderCapacidade } from "./capacidade.js";
import { renderComunicacoes } from "./comunicacoes.js";
import { renderConfig } from "./config.js";
import { renderFechar } from "./fechar.js";
import { renderAmbiente } from "./empresa.js";
import { renderResumo } from "./empresas.js";
import { renderMinhas } from "./minhas.js";
import { renderRelatorioCliente } from "./relatorio-cliente.js";
import { renderRelatorios } from "./relatorios.js";
import { renderTempo } from "./tempo.js";

// [aba, título, seções que pertencem a ela]
const ABAS = [
  ["", "Hoje", [""]],
  ["empresas", "Empresas", ["empresas", "comunicacoes", "empresa", "rotinas"]],
  ["fechar", "Tempo", ["fechar", "tempo", "capacidade"]],
  ["relatorios", "Relatórios", ["relatorios", "relatorio-cliente"]],
  ["config", "Configurações", ["config"]],
];

// Navegação secundária de uma aba (links), ex.: Tempo › Fechar o dia | Registros.
export function subnav(rotulo, itens, atual) {
  return h(
    "nav",
    { class: "subnav", "aria-label": rotulo },
    itens.map(([href, texto]) => h("a", { href, "aria-current": href === atual ? "page" : null }, texto)),
  );
}

export async function renderTarefas(ctx) {
  const [secao = "", id, sub] = ctx.rota || [];
  const area = h("div", { class: "stack" });
  const aba = ABAS.find(([, , s]) => s.includes(secao)) || ABAS[0];
  anexar(
    ctx.page,
    h(
      "nav",
      { class: "tabs", "aria-label": "Seções de tarefas" },
      ABAS.map(([k, t]) => h("a", { href: `#/m/tarefas${k ? "/" + k : ""}`, "aria-current": k === aba[0] ? "page" : null }, t)),
    ),
  );
  // Navegação secundária fica fora da área, que cada tela redesenha por inteiro.
  if (secao === "empresas" || secao === "comunicacoes")
    anexar(ctx.page, subnav("Empresas", [["#/m/tarefas/empresas", "Painel das empresas"], ["#/m/tarefas/comunicacoes", "E-mails recebidos"]], `#/m/tarefas/${secao}`));
  if (secao === "fechar" || secao === "tempo" || secao === "capacidade")
    anexar(
      ctx.page,
      subnav("Tempo", [["#/m/tarefas/fechar", "Fechar o dia"], ["#/m/tarefas/tempo", "Registros e relatórios"], ["#/m/tarefas/capacidade", "Capacidade da equipe"]], `#/m/tarefas/${secao}`),
    );
  if (secao === "relatorios" || secao === "relatorio-cliente")
    anexar(ctx.page, subnav("Relatórios", [["#/m/tarefas/relatorios", "Prazos e checklists"], ["#/m/tarefas/relatorio-cliente", "Relatório ao cliente"]], `#/m/tarefas/${secao}`));
  anexar(ctx.page, area);
  const c = { ...ctx, area };
  if (secao === "empresa" && id) return renderAmbiente(c, id, sub);
  if (secao === "rotinas" && id) return renderAmbiente(c, id, "rotinas");
  if (secao === "empresas") return renderResumo(c);
  if (secao === "comunicacoes") return renderComunicacoes(c);
  if (secao === "fechar") return renderFechar(c, id);
  if (secao === "tempo") return renderTempo(c);
  if (secao === "capacidade") return renderCapacidade(c, id);
  if (secao === "config") return renderConfig(c);
  if (secao === "relatorios") return renderRelatorios(c);
  if (secao === "relatorio-cliente") return renderRelatorioCliente(c, id, sub);
  return renderMinhas(c);
}
