// Aba "Simulador": responde ao diagnóstico de um cliente hipotético e mostra o preço de cada
// plano, com a composição e o alerta quando a hora efetiva fica abaixo da hora mínima.
// Não grava nada: as propostas para clientes ficarão no módulo Propostas.
import { api } from "../../api.js";
import { anexar, colocar, h } from "../../dom.js";
import { analisarPreco, calcularPlanos, formatarHoras, formatarNumero, sufixoPreco, validarCustos, validarTabela } from "../../shared/precificacao.js";
import { campoNumero, campoSelect, rotulo } from "../campos.js";
import { moeda } from "./comum.js";

export async function renderSimulador(ctx) {
  const { area, dados } = ctx;
  const ativas = dados.tables.filter((t) => t.active);
  if (!ativas.length) {
    anexar(area, h("div", { class: "card" }, h("div", { class: "empty" }, h("h2", {}, "Nenhuma tabela ativa"), h("p", {}, "Crie ou ative uma tabela de preço para simular."))));
    return;
  }
  let custos;
  try {
    custos = validarCustos(dados.costs.doc);
  } catch (e) {
    anexar(area, h("div", { class: "alert alert-warn" }, `Confira o Custo da hora: ${e.message}`));
    return;
  }
  const pedida = ctx.rota?.[1];
  let tabelaId = ativas.some((t) => t.id === pedida) ? pedida : ativas[0].id;
  const formulario = h("div", { class: "stack" });
  // Coluna dos planos fixa na tela (computador) e faixa de preços fixa (telas estreitas):
  // o preço muda à vista enquanto as perguntas rolam.
  const resultado = h("div", { class: "stack sim-sticky" });
  const faixa = h("div", { class: "price-strip", "aria-live": "polite" });
  const seletor = campoSelect({
    valor: tabelaId,
    opcoes: ativas.map((t) => [t.id, t.name]),
    aoMudar: (v) => {
      tabelaId = v;
      history.replaceState(null, "", `#/m/precificacao/simulador/${v}`);
      carregar();
    },
  });

  anexar(area, 
    faixa,
    h(
      "div",
      { class: "split split-sim" },
      h(
        "section",
        { class: "card" },
        h("div", { class: "card-body" }, h("h2", {}, "Diagnóstico do cliente"), h("p", { class: "muted small" }, "Simulação: nada é salvo."), rotulo("Tabela de preço", seletor), formulario),
      ),
      resultado,
    ),
  );

  async function carregar() {
    colocar(formulario, h("p", { class: "muted" }, "Carregando…"));
    let tabela;
    try {
      tabela = validarTabela((await api(`/api/pricing?table=${tabelaId}`)).table.doc);
    } catch (e) {
      colocar(formulario, h("div", { class: "alert alert-error" }, e.message));
      return;
    }
    const respostas = { regimeId: tabela.regimes[0]?.id, faturamento: null, criterios: {}, extras: [] };
    // Preços digitados no card de cada plano (só nesta simulação; somem ao trocar de tabela).
    const manuais = {};
    const atualizar = () => {
      const r = calcularPlanos(custos, tabela, respostas);
      const pintarFaixa = () => faixaPrecos(faixa, r.planos.map((p) => ({ nome: p.plano.nome, preco: manuais[p.plano.id] ?? p.preco, recomendado: p.plano.recomendado })));
      mostrarResultado(resultado, r, tabela.modalidade, manuais, pintarFaixa);
      pintarFaixa();
    };
    const campos = camposDiagnostico(tabela, respostas, atualizar);
    colocar(formulario, ...campos);
    atualizar();
  }
  await carregar();
}

// Perguntas do diagnóstico (usadas também no editor de propostas). Altera `respostas` e chama
// `atualizar` a cada mudança.
export function camposDiagnostico(tabela, respostas, atualizar) {
  respostas.criterios ||= {};
  respostas.extras ||= [];
  const campos = [
    rotulo(
      "Regime tributário",
      campoSelect({
        valor: respostas.regimeId ?? "",
        opcoes: [["", "Selecione…"], ...tabela.regimes.map((r) => [r.id, r.nome])],
        aoMudar: (v) => ((respostas.regimeId = v || null), atualizar()),
      }),
    ),
    rotulo("Faturamento médio mensal (R$)", campoNumero({ valor: respostas.faturamento, nulo: true, placeholder: "0,00", aoMudar: (v) => ((respostas.faturamento = v), atualizar()) })),
    ...tabela.criterios.map((c) => {
      let campo;
      if (c.tipo === "numero")
        campo = campoNumero({
          valor: respostas.criterios[c.id] ?? null,
          nulo: true,
          casas: 0,
          placeholder: c.unidade || "quantidade",
          aoMudar: (v) => {
            if (v === null) delete respostas.criterios[c.id];
            else respostas.criterios[c.id] = v;
            atualizar();
          },
        });
      else
        campo = campoSelect({
          valor: respostas.criterios[c.id] ?? "",
          opcoes: [["", "Selecione…"], ...c.opcoes.map((o) => [o.id, o.rotulo])],
          aoMudar: (v) => {
            if (v) respostas.criterios[c.id] = v;
            else delete respostas.criterios[c.id];
            atualizar();
          },
        });
      return rotulo(c.pergunta, campo, c.ajuda || null);
    }),
  ];
  if (tabela.extras.length) {
    const busca = h("input", { class: "input", type: "search", placeholder: "Buscar extra", "aria-label": "Buscar extra" });
    const lista = h(
      "div",
      { class: "check-list" },
      tabela.extras.map((e) =>
        h(
          "label",
          { class: "switch small", dataset: { nome: e.nome.toLowerCase() } },
          h("input", {
            type: "checkbox",
            checked: respostas.extras.includes(e.id),
            onchange: (ev) => {
              respostas.extras = ev.target.checked ? [...respostas.extras, e.id] : respostas.extras.filter((x) => x !== e.id);
              atualizar();
            },
          }),
          `${e.nome} `,
          h("span", { class: "muted" }, e.tipo === "avulso" ? "(avulso)" : "(mensal)"),
        ),
      ),
    );
    busca.addEventListener("input", () => {
      const t = busca.value.trim().toLowerCase();
      for (const l of lista.children) l.hidden = t && !l.dataset.nome.includes(t);
    });
    campos.push(h("div", { class: "field" }, h("span", {}, "Serviços extras"), tabela.extras.length > 8 ? busca : null, lista));
  }
  return campos;
}

// Faixa com o preço de cada plano (fixa no topo em telas estreitas).
export function faixaPrecos(el, planos) {
  colocar(
    el,
    planos.map((p) => h("div", { class: `price-strip-item${p.recomendado ? " rec" : ""}` }, h("span", {}, p.nome), h("strong", {}, moeda(p.preco)))),
  );
}

const SITUACAO = {
  ok: ["badge-ok", "Acima da hora mínima"],
  abaixo: ["badge-danger", "Abaixo da hora mínima"],
  "sem-horas": ["badge-off", "Sem tempo cadastrado"],
};

// Avisos do cálculo: perguntas sem resposta e respostas acima da última faixa (nenhuma soma no preço).
export function avisosDoCalculo(pendentes = [], fora = []) {
  return [
    fora.length
      ? h(
          "div",
          { class: "alert alert-warn", role: "alert" },
          h("strong", {}, `${fora.length} ${fora.length === 1 ? "resposta está fora das faixas (não soma" : "respostas estão fora das faixas (não somam"} no preço)`),
          h("ul", {}, fora.map((x) => h("li", {}, x))),
          h("p", { class: "small" }, 'Na tabela de preço, deixe em branco o limite da última faixa para ela valer como "ou mais".'),
        )
      : null,
    pendentes.length
      ? h("details", { class: "alert alert-warn" }, h("summary", {}, `${pendentes.length} ${pendentes.length === 1 ? "pergunta sem resposta (não soma" : "perguntas sem resposta (não somam"} no preço)`), h("ul", {}, pendentes.map((p) => h("li", {}, p))))
      : null,
  ];
}

function mostrarResultado(area, r, modalidade = "mensal", manuais = {}, aoMudarPreco = () => {}) {
  const projeto = modalidade === "projeto";
  colocar(area, 
    ...avisosDoCalculo(r.pendentes, r.foraDasFaixas),
    h(
      "div",
      { class: "plan-grid" },
      r.planos.map((p) => {
        // Partes que mudam quando um preço é digitado (sem redesenhar o card, para não perder o foco).
        const precoEl = h("div", { class: "price" });
        const efetivaEl = h("dd");
        const margemEl = h("dd");
        const lucroEl = h("dd");
        const badgeEl = h("span");
        const pintar = () => {
          const manual = manuais[p.plano.id] ?? null;
          const a = manual === null ? p : analisarPreco(r.hora, p, manual);
          const [classe, texto] = SITUACAO[a.situacao];
          colocar(
            precoEl,
            moeda(manual ?? p.preco),
            h("small", {}, sufixoPreco(modalidade)),
            manual !== null ? h("span", { class: "hint" }, `Valor digitado. Calculado: ${moeda(p.preco)}`) : null,
          );
          efetivaEl.textContent = a.horaEfetiva === null ? "—" : moeda(a.horaEfetiva);
          margemEl.textContent = `${formatarNumero(a.margemPct, 1)}%`;
          lucroEl.textContent = moeda(a.lucro);
          badgeEl.className = `badge ${classe}`;
          badgeEl.textContent = texto;
        };
        pintar();
        const outroPreco = campoNumero({
          valor: manuais[p.plano.id] ?? null,
          nulo: true,
          placeholder: formatarNumero(p.preco, 2),
          "aria-label": `Simular outro preço para o plano ${p.plano.nome}`,
          aoMudar: (v) => {
            if (v === null) delete manuais[p.plano.id];
            else manuais[p.plano.id] = v;
            pintar();
            aoMudarPreco();
          },
        });
        return h(
          "article",
          { class: `card plan-card${p.plano.recomendado ? " recommended" : ""}` },
          h(
            "div",
            { class: "card-body" },
            h("div", { class: "row between" }, h("h3", {}, p.plano.nome), p.plano.recomendado ? h("span", { class: "badge badge-brand" }, "Recomendado") : null),
            precoEl,
            p.minutos > 0
              ? h(
                  "p",
                  { class: "price-min", title: "Preço mínimo: tempo × hora mínima + valores fixos. Abaixo dele, o plano fica abaixo da margem de segurança." },
                  `Mínimo ${moeda(p.precoMinimo)} · margem ${formatarNumero(p.minimo.margemPct, 1)}%`,
                )
              : null,
            h(
              "dl",
              { class: "kv kv-compact" },
              h("dt", {}, projeto ? "Tempo do projeto" : "Tempo por mês"),
              h("dd", {}, formatarHoras(p.minutos)),
              h("dt", {}, "Hora efetiva"),
              efetivaEl,
              h("dt", {}, "Custo estimado"),
              h("dd", {}, moeda(p.custo)),
              h("dt", {}, "Margem"),
              margemEl,
              h("dt", {}, "Lucro estimado"),
              lucroEl,
            ),
            badgeEl,
            rotulo("Simular outro preço (R$)", outroPreco, "Só para análise interna. Vazio = preço calculado."),
            projeto ? null : composicaoImplantacao(p.implantacao),
            h(
              "details",
              {},
              h("summary", {}, "Composição do preço"),
              h(
                "table",
                { class: "mini-table" },
                h("thead", {}, h("tr", {}, h("th", {}, "Item"), h("th", { class: "num-col" }, "Tempo"), h("th", { class: "num-col" }, "Preço"))),
                h(
                  "tbody",
                  {},
                  p.linhas.map((l) =>
                    h("tr", {}, h("td", {}, l.descricao, l.valor ? h("span", { class: "hint" }, `inclui ${moeda(l.valor)} fixo`) : null), h("td", { class: "num-col" }, formatarHoras(l.minutos)), h("td", { class: "num-col" }, moeda(l.preco))),
                  ),
                ),
                h(
                  "tfoot",
                  {},
                  p.preco !== p.precoCalculado
                    ? h("tr", {}, h("td", { colspan: 2 }, "Arredondamento"), h("td", { class: "num-col" }, moeda(p.preco - p.precoCalculado)))
                    : null,
                  h("tr", { class: "total" }, h("td", { colspan: 2 }, projeto ? "Total do projeto" : "Total mensal"), h("td", { class: "num-col" }, moeda(p.preco))),
                ),
              ),
            ),
          ),
        );
      }),
    ),
    r.avulsos.length
      ? h(
          "section",
          { class: "card" },
          h(
            "div",
            { class: "card-body" },
            h("h3", {}, "Serviços avulsos (cobrança única)"),
            h(
              "table",
              { class: "mini-table" },
              h("tbody", {}, r.avulsos.map((a) => h("tr", {}, h("td", {}, a.descricao), h("td", { class: "num-col" }, formatarHoras(a.minutos)), h("td", { class: "num-col" }, moeda(a.preco))))),
              h("tfoot", {}, h("tr", { class: "total" }, h("td", { colspan: 2 }, "Total avulso"), h("td", { class: "num-col" }, moeda(r.totalAvulsos)))),
            ),
          ),
        )
      : null,
    h(
      "p",
      { class: "muted small" },
      `Hora de venda ${moeda(r.hora.horaVenda)} · hora mínima ${moeda(r.hora.horaMinima)} · custo da hora ${moeda(r.hora.custoHora)}. Hora efetiva = (preço − valores fixos) ÷ tempo.`,
    ),
  );
}

// Implantação do plano (cobrança única): preço, tempo e de onde vem cada parte.
function composicaoImplantacao(imp) {
  if (!imp || imp.preco <= 0) return h("p", { class: "muted small" }, "Implantação: sem cobrança.");
  return h(
    "details",
    {},
    h("summary", {}, `Implantação: ${moeda(imp.preco)} (uma vez) · ${formatarHoras(imp.minutos)}`),
    h(
      "table",
      { class: "mini-table" },
      h("thead", {}, h("tr", {}, h("th", {}, "Item"), h("th", { class: "num-col" }, "Tempo"), h("th", { class: "num-col" }, "Preço"))),
      h(
        "tbody",
        {},
        imp.linhas.map((l) =>
          h("tr", {}, h("td", {}, l.descricao, l.valor ? h("span", { class: "hint" }, `inclui ${moeda(l.valor)} fixo`) : null), h("td", { class: "num-col" }, formatarHoras(l.minutos)), h("td", { class: "num-col" }, moeda(l.preco))),
        ),
        imp.pctMensalidade ? h("tr", {}, h("td", {}, `${formatarNumero(imp.pctMensalidade, 0)}% da mensalidade`), h("td", { class: "num-col" }, "—"), h("td", { class: "num-col" }, moeda(imp.valorPct))) : null,
      ),
      h(
        "tfoot",
        {},
        imp.preco !== imp.precoCalculado ? h("tr", {}, h("td", { colspan: 2 }, "Arredondamento"), h("td", { class: "num-col" }, moeda(imp.preco - imp.precoCalculado))) : null,
        h("tr", { class: "total" }, h("td", { colspan: 2 }, "Total da implantação"), h("td", { class: "num-col" }, moeda(imp.preco))),
        h("tr", {}, h("td", { colspan: 2 }, "Custo estimado"), h("td", { class: "num-col" }, moeda(imp.custo))),
      ),
    ),
  );
}
