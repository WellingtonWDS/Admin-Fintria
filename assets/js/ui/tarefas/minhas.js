// Hoje: atrasadas + tarefas do mês (padrão) ou de um dia, de uma pessoa ou de toda a equipe,
// separadas por empresa (no BPO se trabalha uma empresa por vez). Atrasadas da mesma rotina ficam numa linha só.
import { api } from "../../api.js";
import { colocar, h, icon, toast } from "../../dom.js";
import { formatarDataCurta, formatarDataLonga } from "../../shared/tarefas.js";
import { blocosTarefas, navegadorData, novaAvulsa, vazio } from "./comum.js";
import { itemChecklist } from "./empresa.js";
import { avisoImplantacoes } from "./implantacao.js";

const CHAVE_PESSOA = "fintria.tarefas.pessoa";
const CHAVE_SETOR = "fintria.tarefas.setor";
const CHAVE_PERIODO = "fintria.tarefas.periodo";
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const nomeMes = (m) => `${MESES[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`;
// Mês AAAA-MM somado de n meses; último dia do mês.
const outroMes = (m, n) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
const fimDoMes = (m) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);

export async function renderMinhas(ctx) {
  const { area } = ctx;
  let data = null;
  // "mes" (padrão): todas as tarefas do mês; "dia": só as de um dia.
  let periodo = sessionStorage.getItem(CHAVE_PERIODO) === "dia" ? "dia" : "mes";
  let mes = null;
  let pessoa = sessionStorage.getItem(CHAVE_PESSOA) || "all"; // padrão: todas as tarefas (toda a equipe)
  // Setor escolhido: mostra o que aquele setor vê (as tarefas dele e as de todos os setores).
  let setor = sessionStorage.getItem(CHAVE_SETOR) || "";
  let dados;

  const conteudo = h("div", { class: "stack" });
  const topo = h("div", { class: "section-head" });
  const aviso = h("div");
  colocar(area, aviso, topo, conteudo);
  avisoImplantacoes().then((el) => colocar(aviso, el));

  async function carregar() {
    const q = new URLSearchParams({ view: "day", user: pessoa });
    if (periodo === "mes") {
      const m = mes || new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }).slice(0, 7);
      q.set("date", `${m}-01`);
      q.set("to", fimDoMes(m));
    } else if (data) q.set("date", data);
    try {
      dados = await api(`/api/tasks?${q}`);
    } catch (e) {
      if (pessoa !== "all" && e.status === 400) {
        pessoa = "all";
        sessionStorage.removeItem(CHAVE_PESSOA);
        return carregar();
      }
      throw e;
    }
    if (periodo === "mes") mes = dados.date.slice(0, 7);
    else data = dados.date;
    desenhar();
  }

  function desenhar() {
    const hoje = dados.today;
    const opcoes = { podeEditar: dados.canEdit, team: dados.team, aoMudar: carregar, mostrarData: periodo === "mes" };
    const filtro = h(
      "select",
      { class: "input", style: "width:auto", "aria-label": "De quem" },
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
    // Filtro de setor: só para quem vê todos os setores e quando há setores cadastrados.
    const setores = dados.seesAllSectors !== false ? dados.sectors || [] : [];
    if (!setores.some((s) => s.id === setor)) setor = "";
    const filtroSetor = setores.length
      ? h("select", { class: "input", style: "width:auto", "aria-label": "Setor" }, h("option", { value: "" }, "Todos os setores"), setores.map((s) => h("option", { value: s.id }, `Setor: ${s.name}`)))
      : null;
    if (filtroSetor) {
      filtroSetor.value = setor;
      filtroSetor.addEventListener("change", () => {
        setor = filtroSetor.value;
        sessionStorage.setItem(CHAVE_SETOR, setor);
        desenhar();
      });
    }
    const doSetor = (i) => !setor || !i.setor || i.setor === setor;
    const noMes = periodo === "mes";
    const itens = dados.items.filter(doSetor).sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
    const checklist = dados.checklist.filter(doSetor);
    const recarregar = () => carregar().catch((e) => toast(e.message, "error"));
    const escolha = h(
      "div",
      { class: "seg", role: "radiogroup", "aria-label": "Período" },
      ...[["mes", "Este mês"], ["dia", "Dia"]].map(([v, rot]) =>
        h(
          "label",
          {},
          h("input", {
            type: "radio",
            name: "tarefas-periodo",
            checked: v === periodo,
            onchange: () => {
              periodo = v;
              sessionStorage.setItem(CHAVE_PERIODO, v);
              mes = null;
              data = null;
              recarregar();
            },
          }),
          h("span", {}, rot),
        ),
      ),
    );
    const mesAtual = hoje.slice(0, 7);
    const navegador = noMes
      ? h(
          "div",
          { class: "row nowrap date-nav" },
          h("button", { class: "btn btn-sm", type: "button", "aria-label": "Mês anterior", onclick: () => ((mes = outroMes(mes, -1)), recarregar()) }, "‹"),
          h("strong", { class: "date-title" }, nomeMes(mes).replace(/^./, (c) => c.toUpperCase())),
          h("button", { class: "btn btn-sm", type: "button", "aria-label": "Próximo mês", onclick: () => ((mes = outroMes(mes, 1)), recarregar()) }, "›"),
          mes !== mesAtual ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => ((mes = mesAtual), recarregar()) }, "Este mês") : null,
        )
      : navegadorData(data, hoje, (d) => {
          data = d;
          recarregar();
        }, (d) => (d === hoje ? `Hoje, ${formatarDataLonga(d).toLowerCase()}` : formatarDataLonga(d)));
    colocar(
      topo,
      h(
        "div",
        { class: "stack-sm" },
        navegador,
        noMes ? null : dados.holiday ? h("span", { class: "badge badge-warn" }, `Feriado: ${dados.holiday}`) : !dados.businessDay ? h("span", { class: "badge badge-off" }, "Fim de semana") : null,
      ),
      h(
        "div",
        { class: "row" },
        escolha,
        filtroSetor,
        filtro,
        dados.canEdit && dados.companies.length
          ? h(
              "button",
              {
                class: "btn btn-primary",
                type: "button",
                onclick: async () => {
                  if (await novaAvulsa({ empresas: dados.companies, team: dados.team, hoje: data || dados.today, setores: dados })) await carregar();
                },
              },
              icon("plus"),
              "Tarefa avulsa",
            )
          : null,
      ),
    );

    const atrasadas = itens.filter((i) => i.situacao === "atrasada");
    const doDia = itens.filter((i) => i.situacao !== "feita" && i.situacao !== "atrasada");
    const feitas = itens.filter((i) => i.situacao === "feita");
    const total = itens.length;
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
        h("div", { class: "kpi" }, h("span", {}, noMes ? "A fazer no mês" : "Para o dia"), h("strong", {}, String(doDia.length + feitas.length))),
        h("div", { class: `kpi${atrasadas.length ? " kpi-danger" : ""}` }, h("span", {}, "Atrasadas"), h("strong", {}, String(atrasadas.length))),
        h("div", { class: "kpi" }, h("span", {}, "Concluídas"), h("strong", {}, String(feitas.length)), h("div", { class: "progress" }, h("span", { style: `width:${pct}%` }))),
      ),
      total
        ? porEmpresa(itens).map(([empresaId, nome, itens]) => cartaoEmpresa(empresaId, nome, itens, opcoes))
        : h(
            "div",
            { class: "card" },
            vazio(
              noMes ? "Nada para este mês" : "Nada para este dia",
              pessoa === "mine"
                ? `Você não tem tarefas pendentes ${noMes ? "neste mês" : "nesta data"}. Sem responsável definido na rotina, a tarefa fica com o responsável principal da empresa.`
                : `Nenhuma tarefa ${noMes ? "neste mês" : "nesta data"}.`,
            ),
          ),
      checklist.length
        ? h(
            "div",
            { class: "card" },
            h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Checklist de implantação"), h("p", { class: "muted small" }, noMes ? "Itens com prazo vencido ou até o fim do mês." : "Itens com prazo vencido ou para hoje."))),
            h(
              "ul",
              { class: "task-list checklist" },
              checklist.map((i) =>
                itemChecklist(i, {
                  setores: dados,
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

  // Um cartão por empresa: nome (abre a empresa), resumo e as tarefas.
  function cartaoEmpresa(empresaId, nome, itens, opcoes) {
    const atrasadas = itens.filter((i) => i.situacao === "atrasada").length;
    const abertas = itens.filter((i) => i.situacao !== "feita" && i.situacao !== "atrasada").length;
    const feitas = itens.length - atrasadas - abertas;
    const resumo = [atrasadas ? `${atrasadas} atrasada${atrasadas > 1 ? "s" : ""}` : null, abertas ? `${abertas} ${periodo === "mes" ? "a fazer" : "para o dia"}` : null, feitas ? `${feitas} concluída${feitas > 1 ? "s" : ""}` : null].filter(Boolean).join(" · ");
    return h(
      "div",
      { class: "card task-card" },
      h(
        "div",
        { class: "card-head" },
        h("div", {}, h("h2", {}, h("a", { class: "link-strong", href: `#/m/tarefas/empresa/${empresaId}` }, nome)), h("p", { class: "muted small" }, resumo)),
        h("a", { class: "btn btn-sm", href: `#/m/tarefas/empresa/${empresaId}` }, "Abrir empresa"),
      ),
      blocosTarefas(itens, { ...opcoes, mostrarEmpresa: false }, { tituloDia: periodo === "mes" ? `Em ${nomeMes(mes)}` : data === dados.today ? "Para hoje" : `Para ${formatarDataCurta(data)}` }),
    );
  }

  await carregar();
}

// [empresaId, nome, itens] em ordem alfabética.
function porEmpresa(itens) {
  const m = new Map();
  for (const i of itens) {
    if (!m.has(i.empresaId)) m.set(i.empresaId, [i.empresaId, i.empresa, []]);
    m.get(i.empresaId)[2].push(i);
  }
  return [...m.values()].sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
}
