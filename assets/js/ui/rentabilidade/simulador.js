// Simulador: parte do mês escolhido e mostra o efeito de novos clientes, mais pessoas na
// equipe ou mais custo. Nada é gravado; o cálculo é feito no navegador.
import { colocar, h } from "../../dom.js";
import { rotuloMesLongo, simular } from "../../shared/rentabilidade.js";
import { campoNumero, campoTempo, rotulo } from "../campos.js";
import { horas, moeda, pct } from "./mes.js";

export function renderSimulador(ctx) {
  const { area, dados } = ctx;
  const r = dados.result;
  const comReceita = r.empresas.filter((e) => e.mensalidade > 0);
  const comTempo = r.empresas.filter((e) => e.minutos > 0);
  const media = (lista, f) => (lista.length ? lista.reduce((a, e) => a + f(e), 0) / lista.length : 0);
  const equipe = r.capacidade.equipe;
  const sim = {
    clientes: 0,
    mensalidadeMedia: Math.round(media(comReceita, (e) => e.mensalidade)),
    horasPorCliente: Math.round(media(comTempo, (e) => e.minutos / 60) * 4) / 4,
    pessoas: 0,
    cargaPorPessoa: equipe.length ? Math.round(media(equipe, (p) => p.carga)) : 160,
    custoPorPessoa: 0,
    custoExtra: 0,
  };
  const atual = simular(r, {});
  const saida = h("div", { class: "card" });

  const n = (campo, casas = 2) => campoNumero({ valor: sim[campo], casas, aoMudar: (v) => ((sim[campo] = v), calcular()) });
  const tempo = (campo) => campoTempo({ valor: sim[campo] * 60, aoMudar: (v) => ((sim[campo] = v / 60), calcular()) });

  function calcular() {
    const s = simular(r, sim);
    const linha = (rotuloTxt, a, b, fmt, melhorMaior = true) => {
      const dif = b - a;
      const cor = Math.abs(dif) < 0.005 || melhorMaior === null ? "" : (dif > 0) === melhorMaior ? "text-ok" : "text-danger";
      return h(
        "tr",
        {},
        h("td", {}, rotuloTxt),
        h("td", { class: "num-col" }, fmt(a)),
        h("td", { class: "num-col" }, h("strong", {}, fmt(b))),
        h("td", { class: `num-col ${cor}` }, Math.abs(dif) < 0.005 ? "—" : `${dif > 0 ? "+" : "−"}${fmt(Math.abs(dif))}`),
      );
    };
    const nul = (f) => (v) => (v === null ? "—" : f(v));
    colocar(
      saida,
      h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "Resultado simulado"), h("p", { class: "muted small" }, `Base: ${rotuloMesLongo(dados.month).toLowerCase()} (mês cheio)`))),
      h(
        "div",
        { class: "kpi-row sim-kpis" },
        h("div", { class: `kpi kpi-strong${s.resultado < 0 ? " kpi-danger" : ""}` }, h("span", {}, "Resultado"), h("strong", {}, moeda(s.resultado)), h("small", {}, `Margem ${pct(s.margemPct, 1)}`)),
        h("div", { class: `kpi${s.ocupacaoPct > 100 ? " kpi-danger" : ""}` }, h("span", {}, "Ocupação da equipe"), h("strong", {}, pct(s.ocupacaoPct)), h("small", {}, s.horasLivres >= 0 ? `${horas(s.horasLivres)} livres` : `Faltam ${horas(-s.horasLivres)}`)),
      ),
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "companies" },
          h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", { class: "num-col" }, "Hoje"), h("th", { class: "num-col" }, "Simulado"), h("th", { class: "num-col" }, "Diferença"))),
          h(
            "tbody",
            {},
            linha("Receita", atual.receita, s.receita, moeda),
            linha("Imposto", atual.imposto, s.imposto, moeda, false),
            linha("Gasto da operação", atual.gasto, s.gasto, moeda, false),
            linha("Resultado", atual.resultado, s.resultado, moeda),
            linha("Horas de trabalho", atual.horas, s.horas, horas, null),
            linha("Carga da equipe", atual.carga, s.carga, horas, null),
            h(
              "tr",
              {},
              h("td", {}, "Margem"),
              h("td", { class: "num-col" }, nul((v) => pct(v, 1))(atual.margemPct)),
              h("td", { class: "num-col" }, h("strong", {}, nul((v) => pct(v, 1))(s.margemPct))),
              h("td"),
            ),
            h("tr", {}, h("td", {}, "Custo da hora trabalhada"), h("td", { class: "num-col" }, moeda(atual.valorHora)), h("td", { class: "num-col" }, h("strong", {}, moeda(s.valorHora))), h("td")),
          ),
        ),
      ),
      s.ocupacaoPct > 100 ? h("div", { class: "card-body" }, h("div", { class: "alert alert-warn" }, "A equipe não dá conta dessas horas: aumente a equipe ou reveja o tempo por cliente.")) : null,
    );
  }

  colocar(
    area,
    r.gasto.origem === "custos" && !r.gasto.valor ? h("div", { class: "alert alert-warn" }, "O gasto da operação do mês está zerado. Preencha o Custo da hora ou informe o gasto do mês para simular com números reais.") : null,
    h(
      "div",
      { class: "split split-sim" },
      h(
        "div",
        { class: "card" },
        h("div", { class: "card-head" }, h("div", {}, h("h2", {}, "E se…"), h("p", { class: "muted small" }, "Valores mensais. Nada é gravado."))),
        h(
          "div",
          { class: "card-body stack-sm" },
          h("h3", { class: "small-title" }, "Novos clientes"),
          h("div", { class: "two" }, rotulo("Quantidade", n("clientes", 0)), rotulo("Mensalidade média (R$)", n("mensalidadeMedia"))),
          rotulo("Horas por cliente no mês (h:mm)", tempo("horasPorCliente"), "Sugestão: média atual das empresas com tempo apontado."),
          h("h3", { class: "small-title" }, "Equipe"),
          h("div", { class: "two" }, rotulo("Pessoas a mais (ou a menos)", n("pessoas", 0)), rotulo("Carga mensal por pessoa (h)", n("cargaPorPessoa", 0))),
          rotulo("Custo mensal por pessoa (R$)", n("custoPorPessoa"), "Salário, encargos e benefícios."),
          h("h3", { class: "small-title" }, "Custos"),
          rotulo("Outros custos mensais (R$)", n("custoExtra"), "Sistemas, estrutura… Use valor negativo para uma redução."),
        ),
      ),
      saida,
    ),
  );
  calcular();
}
