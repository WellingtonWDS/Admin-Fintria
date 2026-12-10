// Minhas tarefas: atrasadas + tarefas do dia, de uma pessoa ou de toda a equipe.
import { api } from "../../api.js";
import { colocar, h, icon, toast } from "../../dom.js";
import { formatarDataCurta, formatarDataLonga } from "../../shared/tarefas.js";
import { grupoTarefas, navegadorData, novaAvulsa, vazio } from "./comum.js";
import { itemChecklist } from "./empresa.js";

const CHAVE_PESSOA = "fintria.tarefas.pessoa";

export async function renderMinhas(ctx) {
  const { area } = ctx;
  let data = null;
  let pessoa = sessionStorage.getItem(CHAVE_PESSOA) || "mine";
  let dados;

  const conteudo = h("div", { class: "stack" });
  const topo = h("div", { class: "section-head" });
  colocar(area, topo, conteudo);

  async function carregar() {
    const q = new URLSearchParams({ view: "day", user: pessoa });
    if (data) q.set("date", data);
    try {
      dados = await api(`/api/tasks?${q}`);
    } catch (e) {
      if (pessoa !== "mine" && e.status === 400) {
        pessoa = "mine";
        sessionStorage.removeItem(CHAVE_PESSOA);
        return carregar();
      }
      throw e;
    }
    data = dados.date;
    desenhar();
  }

  function desenhar() {
    const hoje = dados.today;
    const opcoes = { podeEditar: dados.canEdit, team: dados.team, aoMudar: carregar };
    const filtro = h(
      "select",
      { class: "input", "aria-label": "De quem" },
      h("option", { value: "mine" }, "Minhas tarefas"),
      h("option", { value: "all" }, "Toda a equipe"),
      h("option", { value: "none" }, "Sem responsável"),
      dados.team.filter((t) => t.id !== dados.me).map((t) => h("option", { value: t.id }, t.name)),
    );
    filtro.value = pessoa;
    filtro.addEventListener("change", () => {
      pessoa = filtro.value;
      sessionStorage.setItem(CHAVE_PESSOA, pessoa);
      carregar().catch((e) => toast(e.message, "error"));
    });
    colocar(
      topo,
      h(
        "div",
        { class: "stack-sm" },
        navegadorData(data, hoje, (d) => {
          data = d;
          carregar().catch((e) => toast(e.message, "error"));
        }, (d) => (d === hoje ? `Hoje, ${formatarDataLonga(d).toLowerCase()}` : formatarDataLonga(d))),
        dados.holiday ? h("span", { class: "badge badge-warn" }, `Feriado: ${dados.holiday}`) : !dados.businessDay ? h("span", { class: "badge badge-off" }, "Fim de semana") : null,
      ),
      h(
        "div",
        { class: "row" },
        filtro,
        dados.canEdit && dados.companies.length
          ? h(
              "button",
              {
                class: "btn btn-primary",
                type: "button",
                onclick: async () => {
                  if (await novaAvulsa({ empresas: dados.companies, team: dados.team, hoje: data })) await carregar();
                },
              },
              icon("plus"),
              "Tarefa avulsa",
            )
          : null,
      ),
    );

    const atrasadas = dados.items.filter((i) => i.situacao === "atrasada");
    const doDia = dados.items.filter((i) => i.data === data && i.situacao !== "feita" && i.situacao !== "atrasada");
    const feitas = dados.items.filter((i) => i.situacao === "feita");
    const total = dados.items.length;
    const pct = total ? Math.round((feitas.length / total) * 100) : 0;

    if (!dados.companies.length) {
      colocar(conteudo, h("div", { class: "card" }, vazio("Nenhuma empresa para mostrar", dados.seesAll ? "Cadastre empresas em atendimento (situação Ativa ou Em implantação)." : "Você ainda não está na equipe de nenhuma empresa.", "building")));
      return;
    }
    colocar(
      conteudo,
      h(
        "div",
        { class: "kpi-row" },
        h("div", { class: "kpi" }, h("span", {}, "Para o dia"), h("strong", {}, String(doDia.length + feitas.length))),
        h("div", { class: `kpi${atrasadas.length ? " kpi-danger" : ""}` }, h("span", {}, "Atrasadas"), h("strong", {}, String(atrasadas.length))),
        h("div", { class: "kpi" }, h("span", {}, "Concluídas"), h("strong", {}, String(feitas.length)), h("div", { class: "progress" }, h("span", { style: `width:${pct}%` }))),
      ),
      total
        ? h(
            "div",
            { class: "card task-card" },
            grupoTarefas("Atrasadas", atrasadas, opcoes, { finalizarTodas: true }),
            grupoTarefas(data === dados.today ? "Para hoje" : `Para ${formatarDataCurta(data)}`, doDia, opcoes, { finalizarTodas: true }),
            grupoTarefas("Concluídas", feitas, opcoes),
          )
        : h("div", { class: "card" }, vazio("Nada para este dia", pessoa === "mine" ? "Você não tem tarefas pendentes nesta data." : "Nenhuma tarefa nesta data.")),
      dados.checklist.length
        ? h(
            "div",
            { class: "card" },
            h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Checklist de implantação"), h("p", { class: "muted small" }, "Itens com prazo vencido ou para hoje."))),
            h(
              "ul",
              { class: "task-list checklist" },
              dados.checklist.map((i) =>
                itemChecklist(i, {
                  podeEditar: dados.canEdit,
                  team: dados.team,
                  hoje,
                  empresa: dados.companies.find((c) => c.id === i.companyId)?.name,
                  aoMudar: carregar,
                }),
              ),
            ),
          )
        : null,
    );
  }

  await carregar();
}
