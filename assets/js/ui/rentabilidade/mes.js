// Visão do mês: receita × gasto da operação, valor do minuto, capacidade da equipe
// e resultado por empresa (com previsto × real, receitas avulsas e exportação).
import { api } from "../../api.js";
import { colocar, h, icon, openDialog, toast } from "../../dom.js";
import { formatarMoeda, formatarNumero } from "../../shared/precificacao.js";
import { rotuloMesLongo, validarAvulsa, validarGasto } from "../../shared/rentabilidade.js";
import { campoNumero, campoTempo, mostrarTempo, rotulo } from "../campos.js";
import { indicador } from "../comum.js";
import { botaoExportar } from "../exportar.js";

export const moeda = formatarMoeda;
export const pct = (v, casas = 0) => (v === null || v === undefined ? "—" : `${formatarNumero(v, casas)}%`);
export const horas = (h_) => mostrarTempo(h_ * 60);
const corResultado = (v) => (v < 0 ? "text-danger" : null);

export function renderMes(ctx) {
  const { area, dados, recarregar } = ctx;
  const r = dados.result;
  const sem = r.gasto.origem === "custos" && !r.gasto.valor;

  colocar(
    area,
    sem
      ? h(
          "div",
          { class: "alert alert-warn" },
          "O gasto da operação está zerado: preencha o Custo da hora em Precificação ou informe o gasto deste mês abaixo. Sem ele, o valor do minuto e o resultado não fazem sentido.",
        )
      : null,
    !r.minutos
      ? h("div", { class: "alert alert-warn" }, "Nenhum tempo apontado neste mês nas empresas consideradas: o gasto não pôde ser distribuído entre elas.")
      : null,
    h(
      "div",
      { class: "kpi-row" },
      indicador("Receita", moeda(r.receita), `Mensalidades ${moeda(r.mensalidades)} · avulsas ${moeda(r.avulsas)}`),
      indicador("Gasto da operação", moeda(r.gasto.valor), r.gasto.origem === "informado" ? "Informado no mês" : "Custo da hora (Precificação)"),
      indicador("Imposto", moeda(r.imposto), `${formatarNumero(r.impostoPct, 2)}% sobre a receita`),
      h(
        "div",
        { class: `kpi kpi-strong${r.resultado < 0 ? " kpi-danger" : ""}` },
        h("span", {}, "Resultado"),
        h("strong", {}, moeda(r.resultado)),
        h("small", {}, `Margem ${pct(r.margemPct, 1)}`),
      ),
      indicador("Valor do minuto", r.minutos ? moeda(r.valorMinuto) : "—", r.minutos ? `${moeda(r.valorHora)} por hora` : "Sem tempo apontado"),
      indicador("Tempo apontado", horas(r.minutos / 60), `${r.empresas.filter((e) => e.minutos).length} empresa(s) com tempo`),
    ),
    h("div", { class: "grid-cards rent-cards" }, cartaoGasto(dados, recarregar), cartaoCapacidade(r)),
    tabelaEmpresas(dados, recarregar),
  );
}

function cartaoGasto(dados, recarregar) {
  const r = dados.result;
  const reg = r.gasto.registro;
  const v = { source: reg?.source || "custos", amount: reg?.amount ?? null, notes: reg?.notes || "" };
  const pode = dados.canEdit;
  const valor = campoNumero({ valor: v.amount, nulo: true, aoMudar: (x) => (v.amount = x), desabilitado: !pode, "aria-label": "Gasto informado" });
  const campoValor = rotulo("Gasto do mês (R$)", valor, "Folha, encargos, sistemas, aluguel… tudo o que a operação custou no mês.");
  const notas = h("textarea", { class: "input", rows: 2, maxlength: 500, disabled: !pode, "aria-label": "Observação" }, v.notes);
  notas.addEventListener("input", () => (v.notes = notas.value));
  const dica = h("p", { class: "hint" });
  const mostrar = () => {
    campoValor.hidden = v.source !== "informado";
    dica.textContent =
      v.source === "custos"
        ? dados.costMonthly
          ? `Usa o custo mensal cadastrado em Precificação › Custo da hora: ${moeda(dados.costMonthly)}.`
          : "O Custo da hora ainda não foi preenchido em Precificação."
        : "O valor informado vale só para este mês.";
  };
  const seg = h(
    "div",
    { class: "seg", role: "radiogroup", "aria-label": "Origem do gasto" },
    [
      ["custos", "Custo da hora"],
      ["informado", "Informar valor"],
    ].map(([k, t]) => {
      const i = h("input", { type: "radio", name: "origem-gasto", value: k, checked: v.source === k, disabled: !pode });
      i.addEventListener("change", () => ((v.source = k), mostrar()));
      return h("label", {}, i, h("span", {}, t));
    }),
  );
  mostrar();
  const salvar = async () => {
    try {
      const g = validarGasto(v);
      await api("/api/profit", { action: "month", month: dados.month, ...g });
      toast("Gasto do mês salvo.");
      recarregar();
    } catch (e) {
      toast(e.message, "error");
    }
  };
  return h(
    "div",
    { class: "card" },
    h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Gasto da operação"), h("p", { class: "muted small" }, rotuloMesLongo(dados.month)))),
    h(
      "div",
      { class: "card-body stack-sm" },
      seg,
      dica,
      campoValor,
      rotulo("Observação", notas),
      reg?.updatedAt ? h("p", { class: "muted small" }, `Última alteração por ${reg.updatedBy || "—"}`) : null,
      pode ? h("div", { class: "row" }, h("button", { class: "btn btn-primary btn-sm", type: "button", onclick: salvar }, "Salvar gasto do mês")) : null,
    ),
  );
}

function cartaoCapacidade(r) {
  const c = r.capacidade;
  const andamento = c.diasUteis.ate < c.diasUteis.total;
  const barra = (p) => h("span", { class: "progress-mini" }, h("span", { style: `width:${Math.min(100, p || 0)}%` }));
  return h(
    "div",
    { class: "card" },
    h(
      "div",
      { class: "card-head" },
      h(
        "div",
        {},
        h("h2", {}, "Capacidade produtiva"),
        h("p", { class: "muted small" }, andamento ? `${c.diasUteis.ate} de ${c.diasUteis.total} dias úteis — carga proporcional até hoje` : `${c.diasUteis.total} dias úteis no mês`),
      ),
      h("strong", { class: "big-num" }, pct(c.ocupacaoPct)),
    ),
    h(
      "div",
      { class: "card-body" },
      c.equipe.length
        ? h(
            "div",
            { class: "table-wrap" },
            h(
              "table",
              { class: "mini-table" },
              h("thead", {}, h("tr", {}, h("th", {}, "Pessoa"), h("th", { class: "num-col" }, "Carga"), h("th", { class: "num-col" }, "Trabalhado"), h("th", { class: "num-col" }, "Ocupação"))),
              h(
                "tbody",
                {},
                c.equipe.map((p) =>
                  h(
                    "tr",
                    {},
                    h("td", {}, p.nome),
                    h("td", { class: "num-col", title: andamento ? `Mês cheio: ${horas(p.carga)}` : null }, horas(p.cargaAteHoje)),
                    h("td", { class: "num-col" }, horas(p.horas)),
                    h("td", { class: "num-col nowrap" }, barra(p.ocupacaoPct), pct(p.ocupacaoPct)),
                  ),
                ),
                h("tr", { class: "total" }, h("td", {}, "Equipe"), h("td", { class: "num-col" }, horas(c.cargaAteHoje)), h("td", { class: "num-col" }, horas(c.horas)), h("td", { class: "num-col" }, pct(c.ocupacaoPct))),
              ),
            ),
          )
        : h("p", { class: "muted" }, "Ninguém com carga mensal cadastrada. Defina a carga de cada pessoa em Empresas › Equipe."),
      c.fora.length
        ? h("p", { class: "hint" }, `Tempo apontado fora da capacidade (sem carga cadastrada ou que não conta horas): ${c.fora.map((p) => `${p.nome} ${horas(p.horas)}`).join(", ")}.`)
        : null,
    ),
  );
}

function tabelaEmpresas(dados, recarregar) {
  const r = dados.result;
  const r2 = (v) => Math.round(v * 100) / 100;
  const abas = () => [
    {
      nome: "Resultado por empresa",
      linhas: [
        ["Empresa", "Situação", "Responsável", "Mensalidade", "Avulsas", "Receita", "Imposto", "Minutos", "Gasto", "Resultado", "Margem %", "Previsto (min)", "Real/previsto %"],
        ...r.empresas.map((e) => [
          e.nome,
          e.status,
          e.responsavel || "",
          r2(e.mensalidade),
          r2(e.receita - e.mensalidade),
          r2(e.receita),
          r2(e.imposto),
          Math.round(e.minutos),
          r2(e.gasto),
          r2(e.resultado),
          e.margemPct === null ? "" : Math.round(e.margemPct * 10) / 10,
          e.previsto ?? "",
          e.realPct === null ? "" : Math.round(e.realPct),
        ]),
        ["Total", "", "", r2(r.mensalidades), r2(r.avulsas), r2(r.receita), r2(r.imposto), Math.round(r.minutos), r2(r.gastoAlocado), r2(r.resultado), r.margemPct === null ? "" : Math.round(r.margemPct * 10) / 10, "", ""],
      ],
    },
    {
      nome: "Capacidade",
      linhas: [
        ["Pessoa", "Carga (h)", "Carga até hoje (h)", "Trabalhado (h)", "Ocupação %"],
        ...r.capacidade.equipe.map((p) => [p.nome, r2(p.carga), r2(p.cargaAteHoje), r2(p.horas), p.ocupacaoPct === null ? "" : Math.round(p.ocupacaoPct)]),
      ],
    },
  ];

  return h(
    "div",
    { class: "card" },
    h(
      "div",
      { class: "card-head" },
      h("div", {}, h("h2", {}, "Resultado por empresa"), h("p", { class: "muted small" }, "Gasto = minutos apontados × valor do minuto. Previsto = tempo do plano vendido (ou ajustado aqui).")),
      botaoExportar({ arquivo: `rentabilidade-${dados.month.slice(0, 7)}`, abas }),
    ),
    h(
      "div",
      { class: "table-wrap" },
      h(
        "table",
        { class: "companies rent-table" },
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            h("th", {}, "Empresa"),
            h("th", { class: "num-col" }, "Receita"),
            h("th", { class: "num-col" }, "Tempo"),
            h("th", { class: "num-col" }, "Gasto"),
            h("th", { class: "num-col" }, "Resultado"),
            h("th", { class: "num-col" }, "Margem"),
            h("th", { class: "num-col" }, "Previsto × real"),
            h("th", {}),
          ),
        ),
        h(
          "tbody",
          {},
          r.empresas.length
            ? r.empresas.map((e) =>
                h(
                  "tr",
                  {},
                  h(
                    "td",
                    {},
                    h(
                      "div",
                      { class: "who" },
                      h("strong", {}, e.nome),
                      h("span", {}, [e.plano, e.responsavel].filter(Boolean).join(" · ") || "Sem plano vinculado"),
                      h(
                        "span",
                        { class: "chips" },
                        e.status !== "ativa" ? h("span", { class: "badge badge-off" }, e.status === "implantacao" ? "Implantação" : e.status) : null,
                        e.semTrabalho ? h("span", { class: "badge badge-warn" }, "Sem trabalho apontado") : null,
                        !e.receita && e.minutos ? h("span", { class: "badge badge-danger" }, "Sem receita no mês") : null,
                      ),
                    ),
                  ),
                  h("td", { class: "num-col" }, moeda(e.receita), e.avulsas.length ? h("span", { class: "muted small block" }, `+${e.avulsas.length} avulsa(s)`) : null),
                  h("td", { class: "num-col" }, mostrarTempo(e.minutos)),
                  h("td", { class: "num-col" }, moeda(e.gasto)),
                  h("td", { class: `num-col ${corResultado(e.resultado) || ""}` }, h("strong", {}, moeda(e.resultado))),
                  h("td", { class: `num-col ${corResultado(e.resultado) || ""}` }, pct(e.margemPct)),
                  h(
                    "td",
                    { class: "num-col nowrap" },
                    e.previsto ? `${mostrarTempo(e.minutos)} / ${mostrarTempo(e.previsto)}` : "—",
                    e.realPct !== null ? h("span", { class: `muted small block ${e.realPct > 100 ? "text-danger" : ""}` }, pct(e.realPct)) : null,
                  ),
                  h(
                    "td",
                    { class: "actions" },
                    h("button", { class: "btn btn-sm", type: "button", title: "Receitas avulsas da empresa neste mês", onclick: () => dialogoAvulsas(dados, e, recarregar) }, "Avulsas"),
                    h("button", { class: "btn btn-sm", type: "button", title: "Tempo previsto por mês para a empresa", onclick: () => dialogoPrevisto(dados, e, recarregar) }, "Previsto"),
                  ),
                ),
              )
            : h("tr", {}, h("td", { colspan: 8, class: "muted" }, "Nenhuma empresa considerada neste mês.")),
        ),
        r.empresas.length
          ? h(
              "tfoot",
              {},
              h(
                "tr",
                { class: "total" },
                h("td", {}, "Total"),
                h("td", { class: "num-col" }, moeda(r.receita)),
                h("td", { class: "num-col" }, mostrarTempo(r.minutos)),
                h("td", { class: "num-col" }, moeda(r.gastoAlocado)),
                h("td", { class: `num-col ${corResultado(r.resultado) || ""}` }, moeda(r.resultado)),
                h("td", { class: "num-col" }, pct(r.margemPct)),
                h("td"),
                h("td"),
              ),
            )
          : null,
      ),
    ),
  );
}

export function cabecalho(titulo, sub, close) {
  return h(
    "div",
    { class: "dialog-head" },
    h("div", {}, h("h2", {}, titulo), sub ? h("p", { class: "muted small" }, sub) : null),
    h("button", { class: "btn btn-ghost btn-sm", type: "button", "aria-label": "Fechar", onclick: () => close() }, "✕"),
  );
}

async function dialogoAvulsas(dados, e, recarregar) {
  let mudou = false;
  const lista = [...e.avulsas];
  await openDialog((close) => {
    const corpo = h("div", { class: "dialog-body stack-sm" });
    const desc = h("input", { class: "input", type: "text", maxlength: 160, placeholder: "Ex.: Regularização de pendências fiscais" });
    let valor = null;
    const campoValor = campoNumero({ valor: null, nulo: true, aoMudar: (v) => (valor = v), "aria-label": "Valor" });
    const desenhar = () =>
      colocar(
        corpo,
        h("p", { class: "hint" }, "Serviços cobrados à parte da mensalidade neste mês. Entram na receita da empresa."),
        lista.length
          ? h(
              "table",
              { class: "mini-table" },
              h(
                "tbody",
                {},
                lista.map((a) =>
                  h(
                    "tr",
                    {},
                    h("td", {}, a.description),
                    h("td", { class: "num-col" }, moeda(a.amount)),
                    dados.canEdit
                      ? h(
                          "td",
                          { class: "actions" },
                          h(
                            "button",
                            {
                              class: "btn btn-sm btn-ghost",
                              type: "button",
                              "aria-label": `Excluir ${a.description}`,
                              onclick: async () => {
                                if (!confirm(`Excluir a receita avulsa "${a.description}"?`)) return;
                                try {
                                  await api("/api/profit", { action: "extraDelete", id: a.id });
                                  lista.splice(lista.indexOf(a), 1);
                                  mudou = true;
                                  desenhar();
                                } catch (ex) {
                                  toast(ex.message, "error");
                                }
                              },
                            },
                            icon("trash"),
                          ),
                        )
                      : null,
                  ),
                ),
                h("tr", { class: "total" }, h("td", {}, "Total"), h("td", { class: "num-col" }, moeda(lista.reduce((s, a) => s + Number(a.amount), 0))), dados.canEdit ? h("td") : null),
              ),
            )
          : h("p", { class: "muted" }, "Nenhuma receita avulsa neste mês."),
        dados.canEdit
          ? h(
              "form",
              {
                class: "input-row",
                onsubmit: async (ev) => {
                  ev.preventDefault();
                  try {
                    const a = validarAvulsa({ description: desc.value, amount: valor });
                    const { extra } = await api("/api/profit", { action: "extraAdd", company: e.id, month: dados.month, ...a });
                    lista.push(extra);
                    mudou = true;
                    desc.value = "";
                    campoValor.value = "";
                    valor = null;
                    desenhar();
                    desc.focus();
                  } catch (ex) {
                    toast(ex.message, "error");
                  }
                },
              },
              rotulo("Descrição", desc),
              rotulo("Valor (R$)", campoValor),
              h("button", { class: "btn btn-primary btn-sm", type: "submit" }, icon("plus"), "Adicionar"),
            )
          : null,
      );
    desenhar();
    return h(
      "div",
      { class: "dialog" },
      cabecalho("Receitas avulsas", `${e.nome} · ${rotuloMesLongo(dados.month)}`, close),
      corpo,
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Fechar")),
    );
  });
  if (mudou) recarregar();
}

async function dialogoPrevisto(dados, e, recarregar) {
  let minutos = e.previstoManual ? e.previsto : null;
  const ok = await openDialog((close) => {
    const salvar = async (valor) => {
      try {
        await api("/api/profit", { action: "planned", company: e.id, minutes: valor });
        close(true);
      } catch (ex) {
        toast(ex.message, "error");
      }
    };
    return h(
      "div",
      { class: "dialog" },
      cabecalho("Tempo previsto por mês", e.nome, close),
      h(
        "div",
        { class: "dialog-body stack-sm" },
        h(
          "p",
          { class: "hint" },
          e.plano && !e.previstoManual
            ? `Hoje vem do plano vendido (${e.plano}): ${mostrarTempo(e.previsto)} por mês.`
            : e.previstoManual
              ? "Valor ajustado manualmente. Remova o ajuste para voltar ao tempo do plano."
              : "A empresa não tem plano vinculado. Informe quanto tempo por mês foi vendido.",
        ),
        rotulo("Tempo por mês (h:mm)", campoTempo({ valor: minutos, nulo: true, aoMudar: (v) => (minutos = v), desabilitado: !dados.canEdit })),
      ),
      h(
        "div",
        { class: "dialog-foot" },
        dados.canEdit && e.previstoManual ? h("button", { class: "btn btn-ghost", type: "button", onclick: () => salvar(null) }, "Usar o tempo do plano") : null,
        h("span", { class: "grow" }),
        h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"),
        dados.canEdit
          ? h(
              "button",
              {
                class: "btn btn-primary",
                type: "button",
                onclick: () => (minutos === null ? toast("Informe o tempo previsto.", "error") : salvar(minutos)),
              },
              "Salvar",
            )
          : null,
      ),
    );
  });
  if (ok) {
    toast("Tempo previsto salvo.");
    recarregar();
  }
}
