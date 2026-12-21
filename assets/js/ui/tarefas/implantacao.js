// Implantação da empresa (Fase 13): ao assinar o contrato, a empresa recebe as rotinas dos
// serviços do plano e o checklist de implantação com prazo; aqui o gestor escolhe os
// responsáveis e decide o que fazer com as rotinas de serviços que saíram do plano.
// Aba #/m/tarefas/empresa/<id>/implantacao e aviso na tela Hoje.
import { api } from "../../api.js";
import { colocar, h, icon, toast } from "../../dom.js";
import { descreverRepeticao, formatarDataCurta } from "../../shared/tarefas.js";
import { campoSelect } from "../campos.js";
import { cartaoHandoff } from "./handoff.js";

const dataBr = (iso) => (iso ? iso.split("-").reverse().join("/") : "");

function seletorPessoa(team, valor, aoMudar, desabilitado) {
  return campoSelect({
    valor: valor || "",
    opcoes: [["", "Sem responsável"], ...team.map((p) => [p.id, p.name])],
    aoMudar: (v) => aoMudar(v || null),
    desabilitado,
    "aria-label": "Responsável",
  });
}

function secao(titulo, dica, corpo) {
  return h("div", { class: "card" }, h("div", { class: "card-head" }, h("div", {}, h("h2", {}, titulo), dica ? h("p", { class: "muted small" }, dica) : null)), corpo);
}

export async function renderImplantacao(ctx, companyId) {
  const { area } = ctx;
  colocar(area, h("p", { class: "muted" }, "Carregando…"));
  const [d, ficha] = await Promise.all([api(`/api/tasks?view=onboarding&company=${companyId}`), cartaoHandoff(companyId, () => renderImplantacao(ctx, companyId))]);
  const o = d.onboarding;
  const lider = d.members.find((m) => m.lead)?.userId || null;
  const semModelos = !d.templatesWithService
    ? h(
        "div",
        { class: "alert alert-warn" },
        "Nenhuma tarefa padrão está ligada a um serviço. Em Tarefas › Configurações › Tarefas padrão, escolha o serviço de cada uma: é assim que a empresa recebe as rotinas do plano ao assinar.",
      )
    : null;

  async function preparar() {
    try {
      await api("/api/tasks", { action: "onboardingPrepare", company: companyId });
      toast("Implantação preparada pelo plano atual.");
      renderImplantacao(ctx, companyId);
    } catch (e) {
      toast(e.message, "error");
    }
  }
  const botaoPreparar = d.canEdit
    ? h("button", { class: "btn btn-sm", type: "button", onclick: preparar, disabled: !d.plan }, icon("swap"), "Preparar pelo plano atual")
    : null;
  const planoAtual = d.plan ? `${d.plan.table} · ${d.plan.name}` : null;

  if (!o || o.status !== "pendente") {
    colocar(
      area,
      ficha,
      semModelos,
      h(
        "div",
        { class: "card" },
        h(
          "div",
          { class: "card-body stack-sm" },
          h("h2", {}, "Implantação"),
          o
            ? h("p", {}, `Concluída em ${dataBr(o.doneAt?.slice(0, 10))}${o.doneBy ? ` por ${o.doneBy}` : ""}${o.plan ? ` (plano ${o.plan})` : ""}.`)
            : h("p", {}, "Nenhuma implantação registrada para esta empresa."),
          h(
            "p",
            { class: "muted small" },
            "Quando um contrato é assinado, a empresa recebe sozinha as rotinas dos serviços do plano e o checklist de implantação. ",
            planoAtual
              ? `Para uma empresa cadastrada à mão (ou com o plano trocado na ficha), use o botão abaixo: entram as tarefas padrão dos serviços do plano ${planoAtual} que ainda faltam.`
              : "Esta empresa não tem plano vinculado: vincule a tabela e o plano na ficha para preparar a implantação.",
          ),
          botaoPreparar ? h("div", { class: "row" }, botaoPreparar) : null,
        ),
      ),
    );
    return;
  }

  // Escolhas: começa com o responsável principal da empresa (ou o que já estava no item).
  const rotinas = Object.fromEntries(o.added.map((r) => [r.id, r.responsavel || lider]));
  const checklist = Object.fromEntries(o.checklist.map((i) => [i.id, i.assignee || lider]));
  const saem = Object.fromEntries(o.leaving.map((r) => [r.id, "manter"]));
  const ro = !d.canEdit;

  async function concluir(botao) {
    botao.disabled = true;
    try {
      await api("/api/tasks", { action: "onboardingFinish", id: o.id, routines: rotinas, checklist, leaving: saem });
      toast("Implantação concluída. Os responsáveis foram avisados.");
      renderImplantacao(ctx, companyId);
    } catch (e) {
      toast(e.message, "error");
      botao.disabled = false;
    }
  }

  const tabela = (cab, linhas) =>
    h("div", { class: "table-wrap" }, h("table", { class: "companies" }, h("thead", {}, h("tr", {}, cab.map((c) => h("th", {}, c)))), h("tbody", {}, linhas)));

  const origem = o.contractNumber ? `contrato nº ${o.contractNumber}` : "preparada pelo plano da empresa";
  colocar(
    area,
    ficha,
    h(
      "div",
      { class: "alert alert-warn" },
      h("strong", {}, o.change ? "Troca de plano: " : "Implantação pendente: "),
      `${o.plan ? `plano ${o.plan}, ` : ""}${origem}, início em ${dataBr(o.startDate)}. Escolha os responsáveis e conclua — cada pessoa recebe o aviso das suas tarefas.`,
    ),
    !o.added.length ? semModelos : null,
    o.added.length
      ? secao(
          "Rotinas dos serviços do plano",
          "Vieram das tarefas padrão ligadas aos serviços contratados. Datas e detalhes podem ser ajustados depois na aba Rotinas.",
          tabela(
            ["Rotina", "Repetição", "Responsável"],
            o.added.map((r) =>
              h(
                "tr",
                {},
                h("td", {}, h("strong", {}, r.nome)),
                h("td", { class: "muted small" }, descreverRepeticao(r.repeticao)),
                h("td", {}, seletorPessoa(d.team, rotinas[r.id], (v) => (rotinas[r.id] = v), ro)),
              ),
            ),
          ),
        )
      : null,
    o.checklist.length
      ? secao(
          "Checklist de implantação",
          "Prazos contados do início do contrato (ou do dia em que a implantação foi preparada). Quem for escolhido recebe o aviso com o prazo.",
          tabela(
            ["Item", "Prazo", "Responsável"],
            o.checklist.map((i) =>
              h(
                "tr",
                {},
                h("td", {}, h("strong", {}, i.name), i.description ? h("span", { class: "muted small block" }, i.description) : null),
                h("td", { class: "nowrap" }, i.due ? formatarDataCurta(i.due) : "—"),
                h("td", {}, seletorPessoa(d.team, checklist[i.id], (v) => (checklist[i.id] = v), ro)),
              ),
            ),
          ),
        )
      : null,
    o.leaving.length
      ? secao(
          "Rotinas de serviços que saíram do plano",
          "Encerrar tira a rotina das próximas datas a partir de hoje; o que já foi feito continua no histórico.",
          tabela(
            ["Rotina", "Repetição", "O que fazer"],
            o.leaving.map((r) =>
              h(
                "tr",
                {},
                h("td", {}, h("strong", {}, r.nome)),
                h("td", { class: "muted small" }, descreverRepeticao(r.repeticao)),
                h(
                  "td",
                  {},
                  campoSelect({
                    valor: saem[r.id],
                    opcoes: [["manter", "Manter"], ["encerrar", "Encerrar a partir de hoje"]],
                    aoMudar: (v) => (saem[r.id] = v),
                    desabilitado: ro,
                    "aria-label": "O que fazer com a rotina",
                  }),
                ),
              ),
            ),
          ),
        )
      : null,
    d.canEdit
      ? h(
          "div",
          { class: "row" },
          h("span", { class: "grow" }),
          h("button", { class: "btn btn-primary", type: "button", onclick: (e) => concluir(e.currentTarget) }, icon("check"), "Concluir implantação"),
        )
      : h("p", { class: "muted small" }, "Só quem edita Tarefas conclui a implantação."),
  );
}

// Aviso na tela Hoje: implantações esperando os responsáveis.
export async function avisoImplantacoes() {
  let itens;
  try {
    itens = (await api("/api/tasks?view=onboardings")).items;
  } catch {
    return null;
  }
  if (!itens.length) return null;
  return h(
    "div",
    { class: "alert alert-warn" },
    h("strong", {}, itens.length === 1 ? "1 implantação esperando os responsáveis: " : `${itens.length} implantações esperando os responsáveis: `),
    itens.flatMap((i, n) => [n ? ", " : "", h("a", { href: `#/m/tarefas/empresa/${i.companyId}/implantacao` }, i.company + (i.change ? " (troca de plano)" : ""))]),
    ".",
  );
}
