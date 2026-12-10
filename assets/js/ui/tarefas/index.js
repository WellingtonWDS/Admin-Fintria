// Módulo Tarefas.
// #/m/tarefas                  Minhas tarefas (dia, atrasadas, pessoa)
// #/m/tarefas/empresas         painel de empresas (tarefas, checklist e tempo)
// #/m/tarefas/tempo            relatórios e ajustes de tempo
// #/m/tarefas/relatorios       prazos, reaberturas e checklists
// #/m/tarefas/config           regras, feriados, tarefas padrão e checklist padrão
// #/m/tarefas/empresa/<id>     ambiente da empresa (dia, calendário, checklist)
// #/m/tarefas/rotinas/<id>     rotinas da empresa
import { anexar, h } from "../../dom.js";
import { renderConfig } from "./config.js";
import { renderAmbiente } from "./empresa.js";
import { renderResumo } from "./empresas.js";
import { renderMinhas } from "./minhas.js";
import { renderRelatorios } from "./relatorios.js";
import { renderRotinas } from "./rotinas.js";
import { renderTempo } from "./tempo.js";

const ABAS = [
  ["", "Minhas tarefas"],
  ["empresas", "Painel"],
  ["tempo", "Tempo"],
  ["relatorios", "Relatórios"],
  ["config", "Configurações"],
];

export async function renderTarefas(ctx) {
  const [secao = "", id] = ctx.rota || [];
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
  if (secao === "empresa" && id) return renderAmbiente(c, id);
  if (secao === "rotinas" && id) return renderRotinas(c, id);
  if (secao === "empresas") return renderResumo(c);
  if (secao === "config") return renderConfig(c);
  if (secao === "tempo") return renderTempo(c);
  if (secao === "relatorios") return renderRelatorios(c);
  return renderMinhas(c);
}
