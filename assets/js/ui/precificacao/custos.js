// Aba "Custo da hora": custos mensais, capacidade e margens, com o resultado ao vivo.
import { api } from "../../api.js";
import { anexar, baixarJson, colocar, escolherJson, h, icon, registrarPendencias, toast } from "../../dom.js";
import { CATEGORIAS, PROVISAO_PADRAO, calcularHora, formatarNumero, novoId, validarCustos } from "../../shared/precificacao.js";
import { campoNumero, campoSelect, campoTexto, rotulo } from "../campos.js";
import { barraSalvar, clonar, erroBox, indicador, infoAtualizacao, moeda } from "./comum.js";

// Coluna "Resultado": o que quem só vê a Precificação enxerga.
function indicadoresHora(r, doc) {
  return [
    indicador("Custo mensal", moeda(r.custoMensal), doc.resumo ? "Custos, 13º e férias e reserva" : r.provisao ? "Custos + 13º e férias + reserva" : "Custos + reserva"),
    indicador("Horas faturáveis por mês", `${formatarNumero(r.horasFaturaveis, 1)} h`, `${formatarNumero(r.horasMes, 1)} h trabalhadas × ${formatarNumero(doc.faturavelPct, 0)}%`),
    indicador("Custo da hora", moeda(r.custoHora), "Quanto custa cada hora faturável"),
    indicador("Hora mínima", moeda(r.horaMinima), "Com margem de segurança e imposto"),
    indicador("Hora de venda", moeda(r.horaVenda), "Com margem de lucro e imposto. Base das tabelas de preço.", true),
    indicador("Faturamento de equilíbrio", moeda(r.faturamentoEquilibrio), "Só paga custos e imposto"),
    indicador("Faturamento com a agenda cheia", moeda(r.faturamentoCapacidade), "Todas as horas faturáveis vendidas na hora de venda"),
  ];
}

// Modo ver: o servidor manda só o resultado (sem itens, salários, provisões e margens).
function resumoSomenteLeitura(area, dados) {
  let corpo;
  try {
    const doc = validarCustos(dados.costs.doc);
    corpo = h("div", { class: "kpi-row" }, indicadoresHora(calcularHora(doc), doc));
  } catch {
    corpo = h("p", { class: "muted" }, "O custo da hora ainda não foi definido.");
  }
  anexar(
    area,
    h(
      "section",
      { class: "card" },
      h(
        "div",
        { class: "card-body stack" },
        h("h2", {}, "Resultado"),
        h("p", { class: "muted small" }, "Os custos, salários, provisões e margens ficam visíveis só para quem edita a Precificação."),
        corpo,
        h("p", { class: "muted small" }, infoAtualizacao(dados.costs.updatedBy, dados.costs.updatedAt)),
      ),
    ),
  );
}

export function renderCustos(ctx) {
  const { area, dados } = ctx;
  const pode = dados.canEdit;
  if (!pode) return resumoSomenteLeitura(area, dados);
  let salvo = dados.costs;
  let doc = clonar(salvo.doc);
  const erro = erroBox();
  const linhas = h("tbody");
  const totais = h("tfoot");
  const resultado = h("div", { class: "kpis" });
  const formula = h("div", { class: "formula" });

  const { barra, marcar, sujo } = barraSalvar({
    podeEditar: pode,
    info: infoAtualizacao(salvo.updatedBy, salvo.updatedAt),
    aoSalvar: salvar,
    aoDescartar: () => {
      doc = clonar(salvo.doc);
      desenhar();
      marcar(false);
    },
  });
  registrarPendencias(sujo);
  const mudou = () => {
    marcar(true);
    calcular();
  };

  function linhaCusto(item) {
    return h(
      "tr",
      {},
      h("td", {}, campoTexto({ valor: item.descricao, desabilitado: !pode, maxLength: 80, "aria-label": "Descrição", aoMudar: (v) => ((item.descricao = v), mudou()) })),
      h("td", {}, campoSelect({ valor: item.categoria, desabilitado: !pode, "aria-label": "Categoria", opcoes: Object.entries(CATEGORIAS), aoMudar: (v) => ((item.categoria = v), mudou()) })),
      h("td", { class: "num-col" }, campoNumero({ valor: item.valor, desabilitado: !pode, "aria-label": `Valor mensal de ${item.descricao}`, aoMudar: (v) => ((item.valor = v), mudou()) })),
      h(
        "td",
        { class: "cell-check" },
        h("input", { type: "checkbox", checked: !!item.clt, disabled: !pode, "aria-label": `${item.descricao} tem 13º e férias (CLT)`, onchange: (e) => ((item.clt = e.target.checked), mudou()) }),
      ),
      h(
        "td",
        { class: "actions" },
        pode
          ? h("button", { class: "btn btn-ghost btn-sm", type: "button", title: "Remover", "aria-label": `Remover ${item.descricao}`, onclick: () => ((doc.itens = doc.itens.filter((x) => x !== item)), desenhar(), mudou()) }, "✕")
          : null,
      ),
    );
  }

  function parametro(chave, texto, dica, opcoes = {}) {
    return rotulo(texto, campoNumero({ valor: doc[chave] ?? PROVISAO_PADRAO[chave], casas: opcoes.casas ?? 0, desabilitado: !pode, aoMudar: (v) => ((doc[chave] = v), mudou()) }), dica);
  }

  const capacidade = h("div", { class: "form-grid" });
  const provisao = h("div", { class: "form-grid" });
  const resumoProvisao = h("p", { class: "muted small" });
  const margens = h("div", { class: "form-grid" });

  function desenhar() {
    colocar(linhas, ...doc.itens.map(linhaCusto));
    colocar(capacidade, 
      parametro("horasDia", "Horas de trabalho por dia", null, { casas: 1 }),
      parametro("diasSemana", "Dias de trabalho por semana"),
      parametro("feriadosAno", "Feriados por ano (em dias úteis)"),
      parametro("feriasDiasUteis", "Férias por ano (dias úteis)"),
      parametro("pessoas", "Pessoas que atendem clientes", "Quem executa o BPO (você, funcionários).", { casas: 1 }),
      parametro("faturavelPct", "Horas faturáveis (%)", "Parte do tempo que vira entrega ao cliente. Reuniões internas, comercial e retrabalho ficam fora. 70% a 80% é realista.", { casas: 0 }),
    );
    colocar(provisao,
      parametro("provisao13Pct", "13º salário (% ao mês)", "8,33% = um salário dividido em 12 meses.", { casas: 2 }),
      parametro("provisaoFeriasPct", "1/3 de férias (% ao mês)", "2,78% = um terço do salário dividido em 12 meses. Os dias de férias já saem das horas, em Capacidade.", { casas: 2 }),
      parametro("encargosProvisaoPct", "Encargos sobre 13º e férias (%)", "FGTS 8%. Fora do Simples, some o INSS patronal (cerca de 28%).", { casas: 2 }),
    );
    colocar(margens, 
      parametro("reservaPct", "Reserva para imprevistos (%)", "Calculada sobre a soma dos custos e da provisão de 13º e férias."),
      parametro("impostoPct", "Imposto sobre o faturamento (%)", "Ex.: alíquota do Simples. Não lance o imposto também como custo fixo.", { casas: 2 }),
      parametro("margemSegurancaPct", "Margem de segurança (%)", "Define a hora mínima: abaixo dela o preço é alertado."),
      parametro("margemLucroPct", "Margem de lucro (%)", "Define a hora de venda usada nas tabelas de preço."),
    );
    calcular();
  }

  function calcular() {
    let r;
    try {
      r = calcularHora(validarCustos(doc));
      erro.limpar();
    } catch (e) {
      colocar(resultado, h("p", { class: "muted" }, e.message));
      return;
    }
    colocar(totais, 
      ...Object.entries(CATEGORIAS)
        .filter(([k]) => r.porCategoria[k])
        .map(([k, t]) => h("tr", { class: "sub" }, h("td", { colspan: 2 }, t), h("td", { class: "num-col" }, moeda(r.porCategoria[k])), h("td", { colspan: 2 }))),
      r.provisao ? h("tr", { class: "sub" }, h("td", { colspan: 2 }, "Provisão de 13º e férias (rateada)"), h("td", { class: "num-col" }, moeda(r.provisao)), h("td", { colspan: 2 })) : null,
      h("tr", { class: "sub" }, h("td", { colspan: 2 }, `Reserva para imprevistos (${formatarNumero(doc.reservaPct, 0)}%)`), h("td", { class: "num-col" }, moeda(r.reserva)), h("td", { colspan: 2 })),
      h("tr", { class: "total" }, h("td", { colspan: 2 }, "Custo mensal total"), h("td", { class: "num-col" }, moeda(r.custoMensal)), h("td", { colspan: 2 })),
    );
    resumoProvisao.textContent = r.baseClt
      ? `Salários CLT marcados: ${moeda(r.baseClt)} por mês. A provisão de ${moeda(r.provisao)} por mês entra no custo da hora, ou seja, em todos os honorários. Em 12 meses ela soma ${moeda(r.provisao * 12)}: o 13º (${moeda(r.provisao13 * 12)}), o 1/3 de férias (${moeda(r.provisaoFerias * 12)}) e os encargos (${moeda(r.encargosProvisao * 12)}). Separe esse valor todo mês para chegar ao fim do ano com o 13º pago.`
      : 'Marque na coluna "13º e férias" os custos que são salários CLT para ratear esses gastos no honorário mensal.';
    colocar(resultado, ...indicadoresHora(r, doc));
    formula.textContent = `${formatarNumero(r.diasUteisAno, 0)} dias úteis no ano × ${formatarNumero(doc.horasDia, 1)} h ÷ 12 meses × ${formatarNumero(doc.pessoas, 1)} pessoa(s) = ${formatarNumero(r.horasMes, 1)} h por mês.`;
  }

  async function salvar() {
    let normal;
    try {
      normal = validarCustos(doc);
    } catch (e) {
      return erro.mostrar(e.message);
    }
    try {
      const r = await api("/api/pricing", { action: "saveCosts", revision: salvo.revision, doc: normal });
      salvo = { ...salvo, doc: normal, revision: r.revision, updatedAt: r.updatedAt, updatedBy: ctx.user.name };
      doc = clonar(normal);
      marcar(false);
      barra.querySelector(".save-info .muted").textContent = infoAtualizacao(ctx.user.name, r.updatedAt);
      toast("Custos salvos.");
    } catch (e) {
      erro.mostrar(e.message);
    }
  }

  const acoes = h(
    "div",
    { class: "row" },
    h("button", { class: "btn btn-sm", type: "button", onclick: () => baixarJson("fintria-custos.json", { tipo: "fintria-custos", versao: 1, doc }) }, "Exportar"),
    pode
      ? h(
          "button",
          {
            class: "btn btn-sm",
            type: "button",
            onclick: async () => {
              try {
                const j = await escolherJson();
                if (!j) return;
                doc = validarCustos(j.tipo === "fintria-custos" ? j.doc : j);
                desenhar();
                marcar(true);
                toast("Custos importados. Confira e salve.");
              } catch (e) {
                toast(e.message, "error");
              }
            },
          },
          "Importar",
        )
      : null,
  );

  anexar(area, 
    h(
      "div",
      { class: "split" },
      h(
        "div",
        { class: "stack" },
        h(
          "section",
          { class: "card" },
          h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Custos mensais"), h("p", { class: "muted small" }, "Tudo o que a Fintria gasta por mês para operar, incluindo o pró-labore.")), acoes),
          h(
            "div",
            { class: "table-wrap" },
            h("table", { class: "edit-table" }, h("thead", {}, h("tr", {}, h("th", {}, "Descrição"), h("th", {}, "Categoria"), h("th", { class: "num-col" }, "Valor mensal (R$)"), h("th", { title: "Salário CLT: entra na provisão de 13º e férias" }, "13º e férias"), h("th"))), linhas, totais),
          ),
          pode
            ? h(
                "div",
                { class: "card-foot" },
                h("button", { class: "btn btn-sm", type: "button", onclick: () => (doc.itens.push({ id: novoId(), descricao: "Novo custo", categoria: "outros", valor: 0, clt: false }), desenhar(), mudou()) }, icon("plus"), "Adicionar custo"),
              )
            : null,
        ),
        h("section", { class: "card" }, h("div", { class: "card-body" }, h("h2", {}, "Capacidade"), capacidade, formula)),
        h(
          "section",
          { class: "card" },
          h(
            "div",
            { class: "card-body" },
            h("h2", {}, "13º e férias da equipe"),
            h("p", { class: "muted small" }, "Em vez de cobrar um honorário extra no fim do ano, o 13º e o 1/3 de férias da equipe CLT são rateados nos 12 meses e entram no custo da hora."),
            provisao,
            resumoProvisao,
          ),
        ),
        h("section", { class: "card" }, h("div", { class: "card-body" }, h("h2", {}, "Margens e imposto"), margens)),
        erro.el,
      ),
      h("aside", { class: "card sticky" }, h("div", { class: "card-body" }, h("h2", {}, "Resultado"), resultado)),
    ),
    barra,
  );
  desenhar();
}
