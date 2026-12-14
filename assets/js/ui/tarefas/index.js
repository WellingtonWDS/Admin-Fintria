// Módulo Tarefas.
// #/m/tarefas                  Minhas tarefas (dia, atrasadas, pessoa)
// #/m/tarefas/empresas         painel de empresas (tarefas, checklist e tempo)
// #/m/tarefas/fechar[/<data>]  fechar o dia: sugestões para lançar o tempo que faltou
// #/m/tarefas/tempo            relatórios e ajustes de tempo
// #/m/tarefas/relatorios       prazos, reaberturas e checklists
// #/m/tarefas/comunicacoes     e-mails recebidos dos clientes (todas as empresas)
// #/m/tarefas/config           regras, feriados, tarefas padrão e checklist padrão
// #/m/tarefas/empresa/<id>[/<aba>]  ambiente da empresa (dia, calendário, checklist, comunicacoes)
// #/m/tarefas/rotinas/<id>     rotinas da empresa
import { anexar, h } from "../../dom.js";
import { renderComunicacoes } from "./comunicacoes.js";
import { renderConfig } from "./config.js";
import { renderFechar } from "./fechar.js";
import { renderAmbiente } from "./empresa.js";
import { renderResumo } from "./empresas.js";
import { renderMinhas } from "./minhas.js";
import { renderRelatorios } from "./relatorios.js";
import { renderRotinas } from "./rotinas.js";
import { renderTempo } from "./tempo.js";

const ABAS = [
  ["", "Minhas tarefas"],
  ["fechar", "Fechar o dia"],
  ["empresas", "Painel"],
  ["tempo", "Tempo"],
  ["comunicacoes", "Comunicações"],
  ["relatorios", "Relatórios"],
  ["config", "Configurações"],
];

export async function renderTarefas(ctx) {
  const [secao = "", id, sub] = ctx.rota || [];
  const area = h("div", { class: "stack" });
  if (secao !== "empresa" && secao !== "rotinas")
    anexar(
      ctx.page,
      h(
        "nav",
        { class: "tabs", "aria-label": "Seções de tarefas" },
        ABAS.map(([k, t]) => h("a", { href: `#/m/tarefas${k ? "/" + k : ""}`, "aria-current": k === secao ? "page" : null }, t)),
      ),
    );
  anexar(ctx.page, area);
  const c = { ...ctx, area };
  if (secao === "empresa" && id) return renderAmbiente(c, id, sub);
  if (secao === "rotinas" && id) return renderRotinas(c, id);
  if (secao === "empresas") return renderResumo(c);
  if (secao === "config") return renderConfig(c);
  if (secao === "tempo") return renderTempo(c);
  if (secao === "fechar") return renderFechar(c, id);
  if (secao === "comunicacoes") return renderComunicacoes(c);
  if (secao === "relatorios") return renderRelatorios(c);
  return renderMinhas(c);
}
