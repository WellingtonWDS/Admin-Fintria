// Resumo por empresa: tarefas do dia, atrasadas e andamento do checklist.
import { api } from "../../api.js";
import { colocar, h } from "../../dom.js";
import { PRIORIDADES } from "../../shared/empresas.js";
import { CORES_PRIORIDADE, CORES_SITUACAO } from "../empresas/lista.js";
import { vazio } from "./comum.js";

export async function renderResumo(ctx) {
  const { area } = ctx;
  const dados = await api("/api/tasks?view=summary");
  const busca = h("input", { class: "input", type: "search", placeholder: "Buscar empresa", "aria-label": "Buscar empresa" });
  const corpo = h("tbody");
  const nomeLider = (c) => c.members.find((m) => m.lead)?.name || "—";

  function desenhar() {
    const t = busca.value.trim().toLocaleLowerCase("pt-BR");
    const lista = dados.companies.filter((c) => !t || c.name.toLocaleLowerCase("pt-BR").includes(t));
    colocar(
      corpo,
      lista.length
        ? lista.map((c) => {
            const pct = c.checklistTotal ? Math.round(((c.checklistTotal - c.checklistOpen) / c.checklistTotal) * 100) : null;
            return h(
              "tr",
              {},
              h(
                "td",
                {},
                h(
                  "div",
                  { class: "who" },
                  h("a", { class: "link-strong", href: `#/m/tarefas/empresa/${c.id}` }, c.name),
                  h("span", {}, nomeLider(c)),
                ),
              ),
              h("td", {}, h("span", { class: `badge ${CORES_SITUACAO[c.status] || ""}` }, c.status === "implantacao" ? "Em implantação" : "Ativa"), " ", c.priority !== "media" ? h("span", { class: `badge ${CORES_PRIORIDADE[c.priority]}` }, PRIORIDADES.find(([k]) => k === c.priority)?.[1]) : null),
              h("td", { class: "num-col" }, `${c.doneToday}/${c.today + c.doneToday}`),
              h("td", { class: "num-col" }, c.overdue ? h("span", { class: "badge badge-danger" }, String(c.overdue)) : "0"),
              h(
                "td",
                { class: "nowrap" },
                pct === null ? "—" : [h("span", { class: "progress-mini" }, h("span", { style: `width:${pct}%` })), `${pct}%`],
                c.checklistLate ? h("span", { class: "badge badge-danger", style: "margin-left:6px" }, `${c.checklistLate} vencido${c.checklistLate > 1 ? "s" : ""}`) : null,
              ),
              h("td", { class: "num-col" }, c.routines ? String(c.routines) : h("a", { href: `#/m/tarefas/rotinas/${c.id}` }, dados.canEdit ? "Configurar" : "0")),
              h("td", { class: "actions" }, h("a", { class: "btn btn-sm", href: `#/m/tarefas/empresa/${c.id}` }, "Abrir")),
            );
          })
        : h("tr", {}, h("td", { colspan: 7, class: "muted" }, "Nenhuma empresa encontrada.")),
    );
  }
  busca.addEventListener("input", desenhar);

  if (!dados.companies.length) {
    colocar(area, h("div", { class: "card" }, vazio("Nenhuma empresa em atendimento", dados.seesAll ? "Empresas com situação Ativa ou Em implantação aparecem aqui." : "Você ainda não está na equipe de nenhuma empresa.", "building")));
    return;
  }
  const totais = dados.companies.reduce((a, c) => ({ hoje: a.hoje + c.today, feitas: a.feitas + c.doneToday, atrasadas: a.atrasadas + c.overdue }), { hoje: 0, feitas: 0, atrasadas: 0 });
  colocar(
    area,
    h(
      "div",
      { class: "kpi-row" },
      h("div", { class: "kpi" }, h("span", {}, "Empresas"), h("strong", {}, String(dados.companies.length))),
      h("div", { class: "kpi" }, h("span", {}, "Pendentes hoje"), h("strong", {}, String(totais.hoje))),
      h("div", { class: "kpi" }, h("span", {}, "Concluídas hoje"), h("strong", {}, String(totais.feitas))),
      h("div", { class: `kpi${totais.atrasadas ? " kpi-danger" : ""}` }, h("span", {}, "Atrasadas"), h("strong", {}, String(totais.atrasadas))),
    ),
    h(
      "div",
      { class: "card" },
      h("div", { class: "toolbar" }, busca),
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "companies" },
          h(
            "thead",
            {},
            h("tr", {}, h("th", {}, "Empresa"), h("th", {}, "Situação"), h("th", { class: "num-col" }, "Hoje"), h("th", { class: "num-col" }, "Atrasadas"), h("th", {}, "Checklist"), h("th", { class: "num-col" }, "Rotinas"), h("th", {})),
          ),
          corpo,
        ),
      ),
    ),
  );
  desenhar();
}
