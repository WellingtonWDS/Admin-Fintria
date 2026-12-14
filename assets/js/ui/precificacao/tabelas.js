// Aba "Tabelas de preço": lista das tabelas (uma por nicho) e editor de cada uma.
import { api } from "../../api.js";
import { anexar, baixarJson, colocar, escolherJson, formatDateTime, h, icon, openDialog, registrarPendencias, toast } from "../../dom.js";
import {
  ARREDONDAMENTOS,
  COBRANCAS_CRITERIO,
  MODALIDADES,
  TIPOS_CRITERIO,
  calcularHora,
  descreverFaixa,
  formatarHoras,
  formatarNumero,
  implantacaoVazia,
  limiteFinal,
  novoId,
  opcoesSimNao,
  validarCustos,
  validarTabela,
} from "../../shared/precificacao.js";
import { campoNumero, campoSelect, campoTempo, campoTexto, mostrarTempo, rotulo } from "../campos.js";
import { sugestaoTempo } from "../../shared/tempo-servico.js";
import { barraSalvar, clonar, erroBox, infoAtualizacao, moeda } from "./comum.js";

const REGIMES_PADRAO = [
  ["simples", "Simples Nacional"],
  ["presumido", "Lucro Presumido"],
  ["real", "Lucro Real"],
  ["imunes", "Imunes ou isentas"],
];

function tabelaVazia() {
  return {
    versao: 1,
    arredondarPara: 10,
    servicos: [],
    planos: ["Essencial", "Estratégico", "Executivo"].map((nome, i) => ({ id: novoId(), nome, recomendado: i === 1, valorFixo: 0, implantacao: implantacaoVazia(), servicos: [] })),
    regimes: REGIMES_PADRAO.map(([id, nome]) => ({ id, nome, faixas: [{ ate: null, minutos: 0, valor: 0 }] })),
    criterios: [],
    extras: [],
  };
}

// ------------------------------------------------------------------------- lista ---
export function renderTabelas(ctx) {
  const { area, dados } = ctx;
  const pode = dados.canEdit;
  const nova = pode ? h("button", { class: "btn btn-primary", type: "button", onclick: () => criar(ctx) }, icon("plus"), "Nova tabela") : null;
  anexar(area, 
    h("div", { class: "section-head" }, h("div", {}, h("h2", {}, "Tabelas de preço"), h("p", { class: "muted" }, "Uma tabela por nicho de cliente, com os planos, os critérios de complexidade e os extras.")), nova),
    dados.tables.length
      ? h(
          "div",
          { class: "grid-cards" },
          dados.tables.map((t) =>
            h(
              "a",
              { class: "card module-card", href: `#/m/precificacao/tabelas/${t.id}` },
              h("h2", {}, t.name),
              h("p", {}, t.plans.length ? `Planos: ${t.plans.join(", ")}` : "Sem planos"),
              h("div", { class: "row" }, t.active ? h("span", { class: "badge badge-ok" }, "Ativa") : h("span", { class: "badge badge-off" }, "Inativa"), h("span", { class: "badge" }, `Versão ${t.revision}`)),
              h("p", { class: "muted small" }, infoAtualizacao(t.updatedBy, t.updatedAt)),
            ),
          ),
        )
      : h("div", { class: "card" }, h("div", { class: "empty" }, h("h2", {}, "Nenhuma tabela de preço"), h("p", {}, "Crie a primeira tabela para começar a simular preços."))),
  );
}

async function criar(ctx, base) {
  const resultado = await openDialog((close) => {
    const nome = h("input", { class: "input", required: true, maxLength: 120, value: base ? `${base.name} (cópia)` : "", placeholder: "Ex.: BPO — Entidades e Associações" });
    const origem = base
      ? null
      : campoSelect({ valor: "", aoMudar: () => {}, opcoes: [["", "Começar do zero (3 planos e 4 regimes)"], ...ctx.dados.tables.map((t) => [t.id, `Copiar de: ${t.name}`])] });
    const erro = h("div", { class: "alert alert-error", hidden: true });
    const form = h(
      "form",
      { class: "dialog" },
      h("div", { class: "dialog-head" }, h("h2", {}, base ? "Duplicar tabela" : "Nova tabela de preço")),
      h("div", { class: "dialog-body" }, rotulo("Nome (nicho)", nome), origem ? rotulo("Ponto de partida", origem) : null, erro),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close() }, "Cancelar"), h("button", { class: "btn btn-primary", type: "submit" }, "Criar")),
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        let doc = base?.doc;
        if (!doc && origem?.value) doc = (await api(`/api/pricing?table=${origem.value}`)).table.doc;
        const r = await api("/api/pricing", { action: "saveTable", id: null, name: nome.value, active: true, doc: doc || tabelaVazia() });
        close(r.table);
      } catch (ex) {
        erro.textContent = ex.message;
        erro.hidden = false;
      }
    });
    return form;
  });
  if (resultado) {
    toast("Tabela criada.");
    location.hash = `#/m/precificacao/tabelas/${resultado.id}`;
  }
}

// ------------------------------------------------------------------------ editor ---
export async function renderEditorTabela(ctx, id) {
  const { area, dados } = ctx;
  const pode = dados.canEdit;
  let salvo = (await api(`/api/pricing?table=${encodeURIComponent(id)}`)).table;
  let doc = clonar(salvo.doc);
  let nome = salvo.name;
  let ativa = salvo.active;
  let hora = null;
  try {
    hora = calcularHora(validarCustos(dados.costs.doc));
  } catch {}
  const erro = erroBox();
  const corpo = h("div", { class: "stack" });
  // Tempo medido nas tarefas (últimos 6 meses), para sugerir o tempo de cada serviço por plano.
  let medido = null;
  let cartaoPlanos = null;

  const { barra, marcar, sujo } = barraSalvar({
    podeEditar: pode,
    info: infoAtualizacao(salvo.updatedBy, salvo.updatedAt),
    aoSalvar: salvar,
    aoDescartar: () => {
      doc = clonar(salvo.doc);
      nome = salvo.name;
      ativa = salvo.active;
      desenhar();
      marcar(false);
    },
  });
  registrarPendencias(sujo);
  const mudou = () => marcar(true);
  // Mudança que altera a estrutura (incluir/remover itens): redesenha a seção.
  const refazer = () => (mudou(), desenhar());

  const titulo = h("h2", {}, nome);
  anexar(area, 
    h(
      "div",
      { class: "section-head" },
      h("div", {}, h("a", { href: "#/m/precificacao/tabelas", class: "muted small back" }, "‹ Tabelas de preço"), titulo),
      h(
        "div",
        { class: "row" },
        h("a", { class: "btn btn-sm", href: `#/m/precificacao/simulador/${id}` }, "Simular"),
        h("button", { class: "btn btn-sm", type: "button", onclick: () => baixarJson(`tabela-${nome.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`, { tipo: "fintria-tabela-preco", versao: 1, nome, doc }) }, "Exportar"),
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
                    doc = validarTabela(j.tipo === "fintria-tabela-preco" ? j.doc : j);
                    desenhar();
                    mudou();
                    toast("Tabela importada. Confira e salve.");
                  } catch (e) {
                    toast(e.message, "error");
                  }
                },
              },
              "Importar",
            )
          : null,
        pode ? h("button", { class: "btn btn-sm", type: "button", onclick: () => criar(ctx, { name: nome, doc }) }, "Duplicar") : null,
      ),
    ),
    hora ? null : h("div", { class: "alert alert-warn" }, "Preencha e salve o Custo da hora para ver os preços calculados."),
    corpo,
    erro.el,
    barra,
  );

  // Seções -----------------------------------------------------------------------
  function secaoDados() {
    return cartao(
      "Dados da tabela",
      null,
      h(
        "div",
        { class: "form-grid" },
        rotulo("Nome (nicho)", campoTexto({ valor: nome, desabilitado: !pode, maxLength: 120, aoMudar: (v) => ((nome = v), (titulo.textContent = v), mudou()) })),
        rotulo(
          "Modalidade de cobrança",
          campoSelect({
            valor: doc.modalidade || "mensal",
            desabilitado: !pode,
            opcoes: Object.entries(MODALIDADES),
            aoMudar: (v) => ((doc.modalidade = v), refazer()),
          }),
          "Projeto: o preço do plano é o valor total do trabalho, sem \"/mês\" e sem implantação.",
        ),
        rotulo(
          "Arredondar o preço final para cima",
          campoSelect({
            valor: doc.arredondarPara,
            desabilitado: !pode,
            opcoes: ARREDONDAMENTOS.map((v) => [v, v ? `Múltiplo de R$ ${v}` : "Não arredondar (centavos)"]),
            aoMudar: (v) => ((doc.arredondarPara = Number(v)), mudou()),
          }),
        ),
        h("label", { class: "switch" }, h("input", { type: "checkbox", checked: ativa, disabled: !pode, onchange: (e) => ((ativa = e.target.checked), mudou()) }), "Tabela ativa (aparece no simulador e nas propostas)"),
      ),
    );
  }

  function secaoPlanos() {
    // Tabelas salvas antes da implantação não têm o campo.
    for (const p of doc.planos) p.implantacao ||= implantacaoVazia();
    const totais = h("tr", { class: "total" });
    const precos = h("tr", { class: "total" });
    const precosImpl = h("tr", { class: "total" });
    const atualizarTotais = () => {
      colocar(precosImpl,
        h("td", {}, "Implantação base (sem critérios)", h("span", { class: "hint" }, "Cobrança única, sobre o preço base do plano.")),
        ...doc.planos.map((p) => {
          if (!hora) return h("td", { class: "num-col" }, "—");
          const base = (p.servicos.reduce((t, s) => t + s.minutos, 0) / 60) * hora.horaVenda + (p.valorFixo || 0);
          const imp = p.implantacao;
          return h("td", { class: "num-col" }, moeda((imp.minutos / 60) * hora.horaVenda + (imp.valor || 0) + ((imp.pctMensalidade || 0) / 100) * base));
        }),
      );
      colocar(totais, h("td", {}, "Tempo total do plano"), ...doc.planos.map((p) => h("td", { class: "num-col" }, formatarHoras(p.servicos.reduce((t, s) => t + s.minutos, 0)))));
      colocar(precos, 
        h("td", {}, "Preço base (sem critérios)", h("span", { class: "hint" }, hora ? `Hora de venda: ${moeda(hora.horaVenda)}` : "")),
        ...doc.planos.map((p) => {
          const min = p.servicos.reduce((t, s) => t + s.minutos, 0);
          return h("td", { class: "num-col" }, hora ? moeda((min / 60) * hora.horaVenda + (p.valorFixo || 0)) : "—");
        }),
      );
    };
    const cabecalho = h(
      "tr",
      {},
      h("th", {}, "Serviço"),
      ...doc.planos.map((p, i) =>
        h(
          "th",
          { class: "plan-col" },
          campoTexto({ valor: p.nome, desabilitado: !pode, maxLength: 60, "aria-label": `Nome do plano ${i + 1}`, aoMudar: (v) => ((p.nome = v), mudou()) }),
          h(
            "div",
            { class: "row small" },
            h("label", { class: "switch" }, h("input", { type: "radio", name: "recomendado", checked: p.recomendado, disabled: !pode, onchange: () => (doc.planos.forEach((x) => (x.recomendado = x === p)), mudou()) }), "Recomendado"),
            pode && doc.planos.length > 1
              ? h("button", { class: "btn btn-ghost btn-sm", type: "button", title: "Remover plano", onclick: () => confirm(`Remover o plano ${p.nome}?`) && ((doc.planos = doc.planos.filter((x) => x !== p)), doc.criterios.forEach((c) => (c.planos = c.planos.filter((x) => x !== p.id))), refazer()) }, "✕")
              : null,
          ),
        ),
      ),
    );
    const linhas = doc.servicos.map((s) =>
      h(
        "tr",
        {},
        h(
          "td",
          {},
          h(
            "div",
            { class: "row nowrap" },
            campoTexto({ valor: s.nome, desabilitado: !pode, maxLength: 100, "aria-label": "Nome do serviço", aoMudar: (v) => ((s.nome = v), mudou()) }),
            pode
              ? h("button", { class: "btn btn-ghost btn-sm", type: "button", title: "Remover serviço", onclick: () => confirm(`Remover o serviço ${s.nome} de todos os planos?`) && ((doc.servicos = doc.servicos.filter((x) => x !== s)), doc.planos.forEach((p) => (p.servicos = p.servicos.filter((x) => x.servicoId !== s.id))), refazer()) }, "✕")
              : null,
          ),
        ),
        ...doc.planos.map((p) => {
          const item = p.servicos.find((x) => x.servicoId === s.id);
          const tempo = campoTempo({ valor: item ? item.minutos : null, nulo: true, desabilitado: !pode || !item, "aria-label": `Tempo de ${s.nome} no plano ${p.nome}`, aoMudar: (v) => {
            const it = p.servicos.find((x) => x.servicoId === s.id);
            if (it) it.minutos = v ?? 0;
            atualizarTotais();
            mudou();
          } });
          const marca = h("input", {
            type: "checkbox",
            checked: !!item,
            disabled: !pode,
            "aria-label": `Incluir ${s.nome} no plano ${p.nome}`,
            onchange: (e) => {
              if (e.target.checked) p.servicos.push({ servicoId: s.id, minutos: 0 });
              else p.servicos = p.servicos.filter((x) => x.servicoId !== s.id);
              tempo.disabled = !e.target.checked;
              tempo.value = e.target.checked ? "0:00" : "";
              atualizarTotais();
              mudou();
            },
          });
          const sug = medido ? sugestaoTempo(medido.result, s.id, { tableId: id, planId: p.id }) : null;
          const usar = sug
            ? h(
                "button",
                {
                  class: "btn btn-ghost btn-sm tempo-medido",
                  type: "button",
                  disabled: !pode,
                  title: `Média real de ${sug.empresas} ${sug.empresas === 1 ? "empresa" : "empresas"} ${sug.escopo === "plano" ? "deste plano" : "com este serviço (nenhuma neste plano ainda)"}, de ${medido.from} a ${medido.to}.${pode ? " Clique para usar." : ""}`,
                  onclick: () => {
                    let it = p.servicos.find((x) => x.servicoId === s.id);
                    if (!it) {
                      it = { servicoId: s.id, minutos: 0 };
                      p.servicos.push(it);
                      marca.checked = true;
                      tempo.disabled = false;
                    }
                    it.minutos = sug.minutos;
                    tempo.value = mostrarTempo(sug.minutos);
                    atualizarTotais();
                    mudou();
                  },
                },
                `medido ${mostrarTempo(sug.minutos)}${sug.escopo === "plano" ? "" : "*"}`,
              )
            : null;
          return h("td", { class: "cell-check" }, h("div", { class: "row nowrap" }, marca, tempo), usar);
        }),
      ),
    );
    const fixos = h(
      "tr",
      {},
      h("td", {}, "Valor fixo adicional (R$)", h("span", { class: "hint" }, "Opcional. Ex.: sistema incluso no plano.")),
      ...doc.planos.map((p) => h("td", { class: "num-col" }, campoNumero({ valor: p.valorFixo, desabilitado: !pode, aoMudar: (v) => ((p.valorFixo = v ?? 0), atualizarTotais(), mudou()) }))),
    );
    const linhaImpl = (rotuloTexto, dica, campo) =>
      h("tr", { class: "impl-row" }, h("td", {}, rotuloTexto, dica ? h("span", { class: "hint" }, dica) : null), ...doc.planos.map((p) => h("td", { class: "num-col" }, campo(p))));
    const implantacao = [
      h("tr", { class: "group-row" }, h("td", { colspan: doc.planos.length + 1 }, h("strong", {}, "Implantação"), h("span", { class: "hint" }, " Cobrança única no início do contrato. Critérios marcados \"na implantação\" somam aqui."))),
      linhaImpl("Tempo da implantação (h:mm)", "Cadastros, migração, configuração.", (p) =>
        campoTempo({ valor: p.implantacao.minutos, desabilitado: !pode, "aria-label": `Tempo da implantação no plano ${p.nome}`, aoMudar: (v) => ((p.implantacao.minutos = v ?? 0), atualizarTotais(), mudou()) }),
      ),
      linhaImpl("Valor fixo da implantação (R$)", "Opcional.", (p) =>
        campoNumero({ valor: p.implantacao.valor, desabilitado: !pode, "aria-label": `Valor fixo da implantação no plano ${p.nome}`, aoMudar: (v) => ((p.implantacao.valor = v ?? 0), atualizarTotais(), mudou()) }),
      ),
      linhaImpl("% da mensalidade", "Ex.: 100 = uma mensalidade.", (p) =>
        campoNumero({ valor: p.implantacao.pctMensalidade, desabilitado: !pode, "aria-label": `Implantação em % da mensalidade no plano ${p.nome}`, aoMudar: (v) => ((p.implantacao.pctMensalidade = v ?? 0), atualizarTotais(), mudou()) }),
      ),
      precosImpl,
    ];
    atualizarTotais();
    return cartao(
      "Planos e serviços",
      medido?.result.servicos.length
        ? `Marque os serviços de cada plano e o tempo ${doc.modalidade === "projeto" ? "total que cada um consome no projeto" : "por mês que cada um consome"} (h:mm). O preço base sai do tempo × hora de venda. "medido" é a média real por empresa nos últimos 6 meses (Precificação › Tempo real); com *, vem de empresas de outros planos.`
        : `Marque os serviços de cada plano e o tempo ${doc.modalidade === "projeto" ? "total que cada um consome no projeto" : "por mês que cada um consome"} (h:mm). O preço base sai do tempo × hora de venda. Quando as tarefas tiverem tempo registrado e um serviço ligado, aparece aqui o tempo medido.`,
      h("div", { class: "table-wrap" }, h("table", { class: "edit-table matrix" }, h("thead", {}, cabecalho), h("tbody", {}, linhas), h("tfoot", {}, fixos, totais, precos, ...(doc.modalidade === "projeto" ? [] : implantacao)))),
      pode
        ? h(
            "div",
            { class: "card-foot" },
            h("button", { class: "btn btn-sm", type: "button", onclick: () => (doc.servicos.push({ id: novoId(), nome: "Novo serviço", descricao: "" }), refazer()) }, icon("plus"), "Adicionar serviço"),
            doc.planos.length < 10 ? h("button", { class: "btn btn-sm", type: "button", onclick: () => (doc.planos.push({ id: novoId(), nome: "Novo plano", recomendado: false, valorFixo: 0, implantacao: implantacaoVazia(), servicos: [] }), refazer()) }, icon("plus"), "Adicionar plano") : null,
          )
        : null,
    );
  }

  function tabelaFaixas(faixas, { formato, unidade, porUnidade }) {
    const corpoF = h("tbody");
    // Aviso quando a última faixa tem limite: o que passar dele não soma nada no preço.
    const aviso = h("p", { class: "alert alert-warn small", role: "status", hidden: true });
    const atualizarAviso = () => {
      const lim = limiteFinal(faixas);
      aviso.hidden = lim === null || !Number.isFinite(lim);
      if (!aviso.hidden) {
        const fmt = formato === "moeda" ? moeda(lim) : formatarNumero(lim);
        aviso.textContent = `A última faixa vai até ${fmt}: ${formato === "moeda" ? "faturamento" : "resposta"} acima disso não soma nada no preço. Deixe em branco o limite da última faixa para ela valer como "ou mais".`;
      }
    };
    const desenharF = () => {
      atualizarAviso();
      colocar(corpoF, 
        ...faixas.map((f) => {
          const desc = h("td", { class: "muted small" });
          const atualizarDesc = () => {
            try {
              desc.textContent = descreverFaixa(faixas, f, formato);
            } catch {
              desc.textContent = "";
            }
          };
          atualizarDesc();
          return h(
            "tr",
            {},
            h("td", { class: "num-col" }, campoNumero({ valor: f.ate, nulo: true, casas: formato === "moeda" ? 2 : 0, placeholder: "ou mais", desabilitado: !pode, "aria-label": "Limite da faixa", aoMudar: (v) => ((f.ate = v), mudou(), atualizarTodas()) })),
            desc,
            porUnidade ? h("td", { class: "cell-check" }, h("input", { type: "checkbox", checked: f.porUnidade, disabled: !pode, "aria-label": "Multiplicar pela quantidade", onchange: (e) => ((f.porUnidade = e.target.checked), mudou()) })) : null,
            h("td", { class: "num-col" }, campoTempo({ valor: f.minutos, desabilitado: !pode, "aria-label": "Tempo", aoMudar: (v) => ((f.minutos = v), mudou()) })),
            h("td", { class: "num-col" }, campoNumero({ valor: f.valor, desabilitado: !pode, "aria-label": "Valor", aoMudar: (v) => ((f.valor = v ?? 0), mudou()) })),
            h("td", { class: "actions" }, pode && faixas.length > 1 ? h("button", { class: "btn btn-ghost btn-sm", type: "button", title: "Remover faixa", onclick: () => (faixas.splice(faixas.indexOf(f), 1), mudou(), desenharF()) }, "✕") : null),
          );
          function atualizarTodas() {
            atualizarAviso();
            corpoF.querySelectorAll("tr").forEach((tr, i) => {
              try {
                tr.children[1].textContent = descreverFaixa(faixas, faixas[i], formato);
              } catch {}
            });
          }
        }),
      );
    };
    desenharF();
    return h(
      "div",
      { class: "stack-sm" },
      h(
        "div",
        { class: "table-wrap" },
        h(
          "table",
          { class: "edit-table compact" },
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              h("th", { class: "num-col" }, formato === "moeda" ? "Faturamento até (R$)" : `Até (${unidade || "quantidade"})`),
              h("th", {}, "Faixa"),
              porUnidade ? h("th", { title: "Tempo e valor multiplicados pela quantidade informada" }, "Por unidade") : null,
              h("th", { class: "num-col" }, "Tempo (h:mm)"),
              h("th", { class: "num-col" }, "Valor (R$)"),
              h("th"),
            ),
          ),
          corpoF,
        ),
      ),
      aviso,
      pode ? h("div", {}, h("button", { class: "btn btn-sm", type: "button", onclick: () => (faixas.push({ ate: null, ...(porUnidade ? { porUnidade: false } : {}), minutos: 0, valor: 0 }), mudou(), desenharF()) }, icon("plus"), "Adicionar faixa")) : null,
    );
  }

  function secaoRegimes() {
    return cartao(
      "Faturamento por regime tributário",
      "Tempo e valor somados ao plano conforme o regime e o faturamento médio mensal do cliente. Deixe o limite em branco na última faixa (\"ou mais\").",
      h(
        "div",
        { class: "stack" },
        doc.regimes.map((r) =>
          h(
            "div",
            { class: "subcard" },
            h(
              "div",
              { class: "row" },
              campoTexto({ valor: r.nome, desabilitado: !pode, maxLength: 60, "aria-label": "Nome do regime", class: "input title-input", aoMudar: (v) => ((r.nome = v), mudou()) }),
              pode ? h("button", { class: "btn btn-ghost btn-sm", type: "button", onclick: () => confirm(`Remover o regime ${r.nome}?`) && ((doc.regimes = doc.regimes.filter((x) => x !== r)), refazer()) }, "Remover regime") : null,
            ),
            tabelaFaixas(r.faixas, { formato: "moeda" }),
          ),
        ),
      ),
      pode ? h("div", { class: "card-foot" }, h("button", { class: "btn btn-sm", type: "button", onclick: () => (doc.regimes.push({ id: novoId(), nome: "Novo regime", faixas: [{ ate: null, minutos: 0, valor: 0 }] }), refazer()) }, icon("plus"), "Adicionar regime")) : null,
    );
  }

  function secaoCriterios() {
    const mover = (c, d) => {
      const i = doc.criterios.indexOf(c);
      const j = i + d;
      if (j < 0 || j >= doc.criterios.length) return;
      [doc.criterios[i], doc.criterios[j]] = [doc.criterios[j], doc.criterios[i]];
      refazer();
    };
    const cartaoCriterio = (c, i) => {
      const conteudo = h("div", { class: "stack-sm" });
      const desenharConteudo = () => {
        if (c.tipo === "numero")
          colocar(conteudo, 
            rotulo("Unidade (opcional)", campoTexto({ valor: c.unidade, desabilitado: !pode, maxLength: 40, placeholder: "Ex.: lançamentos, contas", aoMudar: (v) => ((c.unidade = v), mudou()) })),
            tabelaFaixas(c.faixas, { formato: "numero", unidade: c.unidade, porUnidade: true }),
          );
        else
          colocar(conteudo, 
            h(
              "div",
              { class: "table-wrap" },
              h(
                "table",
                { class: "edit-table compact" },
                h("thead", {}, h("tr", {}, h("th", {}, "Resposta"), h("th", { class: "num-col" }, "Tempo (h:mm)"), h("th", { class: "num-col" }, "Valor (R$)"), h("th"))),
                h(
                  "tbody",
                  {},
                  c.opcoes.map((o) =>
                    h(
                      "tr",
                      {},
                      h("td", {}, c.tipo === "simnao" ? o.rotulo : campoTexto({ valor: o.rotulo, desabilitado: !pode, maxLength: 80, "aria-label": "Resposta", aoMudar: (v) => ((o.rotulo = v), mudou()) })),
                      h("td", { class: "num-col" }, campoTempo({ valor: o.minutos, desabilitado: !pode, "aria-label": "Tempo", aoMudar: (v) => ((o.minutos = v), mudou()) })),
                      h("td", { class: "num-col" }, campoNumero({ valor: o.valor, desabilitado: !pode, "aria-label": "Valor", aoMudar: (v) => ((o.valor = v ?? 0), mudou()) })),
                      h("td", { class: "actions" }, pode && c.tipo === "escolha" && c.opcoes.length > 2 ? h("button", { class: "btn btn-ghost btn-sm", type: "button", onclick: () => ((c.opcoes = c.opcoes.filter((x) => x !== o)), mudou(), desenharConteudo()) }, "✕") : null),
                    ),
                  ),
                ),
              ),
            ),
            pode && c.tipo === "escolha" ? h("div", {}, h("button", { class: "btn btn-sm", type: "button", onclick: () => (c.opcoes.push({ id: novoId(), rotulo: "Nova opção", minutos: 0, valor: 0 }), mudou(), desenharConteudo()) }, icon("plus"), "Adicionar opção")) : null,
          );
      };
      desenharConteudo();
      const tipo = campoSelect({
        valor: c.tipo,
        desabilitado: !pode,
        "aria-label": "Tipo de resposta",
        opcoes: Object.entries(TIPOS_CRITERIO),
        aoMudar: (v) => {
          c.tipo = v;
          delete c.faixas;
          delete c.opcoes;
          delete c.unidade;
          if (v === "numero") Object.assign(c, { unidade: "", faixas: [{ ate: null, porUnidade: false, minutos: 0, valor: 0 }] });
          else if (v === "simnao") c.opcoes = opcoesSimNao();
          else c.opcoes = [{ id: novoId(), rotulo: "Opção 1", minutos: 0, valor: 0 }, { id: novoId(), rotulo: "Opção 2", minutos: 0, valor: 0 }];
          mudou();
          desenharConteudo();
        },
      });
      const cobranca = h(
        "div",
        { class: "row" },
        h("span", { class: "small muted" }, "Cobrança:"),
        campoSelect({
          valor: c.cobranca || "mensal",
          desabilitado: !pode,
          "aria-label": "Quando a resposta é cobrada",
          opcoes: Object.entries(COBRANCAS_CRITERIO),
          aoMudar: (v) => ((c.cobranca = v), mudou()),
        }),
      );
      const planos = h(
        "div",
        { class: "row" },
        h("span", { class: "small muted" }, "Vale para:"),
        doc.planos.map((p) =>
          h(
            "label",
            { class: "switch small" },
            h("input", {
              type: "checkbox",
              checked: !c.planos.length || c.planos.includes(p.id),
              disabled: !pode,
              onchange: (e) => {
                const todos = c.planos.length ? c.planos : doc.planos.map((x) => x.id);
                c.planos = e.target.checked ? [...new Set([...todos, p.id])] : todos.filter((x) => x !== p.id);
                if (c.planos.length === doc.planos.length) c.planos = [];
                mudou();
              },
            }),
            p.nome,
          ),
        ),
      );
      return h(
        "div",
        { class: "subcard" },
        h(
          "div",
          { class: "row criterio-head" },
          h("span", { class: "order" }, String(i + 1)),
          campoTexto({ valor: c.pergunta, desabilitado: !pode, maxLength: 160, "aria-label": "Pergunta", class: "input title-input grow", aoMudar: (v) => ((c.pergunta = v), mudou()) }),
          tipo,
          pode
            ? h(
                "div",
                { class: "row nowrap" },
                h("button", { class: "btn btn-ghost btn-sm", type: "button", title: "Subir", disabled: i === 0, onclick: () => mover(c, -1) }, "↑"),
                h("button", { class: "btn btn-ghost btn-sm", type: "button", title: "Descer", disabled: i === doc.criterios.length - 1, onclick: () => mover(c, 1) }, "↓"),
                h("button", { class: "btn btn-ghost btn-sm", type: "button", title: "Remover critério", onclick: () => confirm("Remover este critério?") && ((doc.criterios = doc.criterios.filter((x) => x !== c)), refazer()) }, "✕"),
              )
            : null,
        ),
        campoTexto({ valor: c.ajuda, desabilitado: !pode, maxLength: 300, placeholder: "Explicação para quem responde (opcional)", aoMudar: (v) => ((c.ajuda = v), mudou()) }),
        h("div", { class: "row between" }, planos, doc.modalidade === "projeto" ? null : cobranca),
        conteudo,
      );
    };
    return cartao(
      "Critérios de complexidade",
      "Perguntas feitas ao cliente. Cada resposta soma tempo (convertido em preço pela hora de venda) e/ou um valor fixo. Em \"Quantidade\", marque \"Por unidade\" para multiplicar pela quantidade informada (ex.: 2 min por lançamento). Em \"Cobrança\", escolha se a resposta soma na mensalidade ou só na implantação (ex.: meses em atraso para pôr em dia).",
      doc.criterios.length ? h("div", { class: "stack" }, doc.criterios.map(cartaoCriterio)) : h("p", { class: "muted" }, "Nenhum critério cadastrado."),
      pode
        ? h(
            "div",
            { class: "card-foot" },
            h("button", { class: "btn btn-sm", type: "button", onclick: () => (doc.criterios.push({ id: novoId(), pergunta: "Nova pergunta", ajuda: "", tipo: "simnao", cobranca: "mensal", planos: [], opcoes: opcoesSimNao() }), refazer()) }, icon("plus"), "Adicionar critério"),
          )
        : null,
    );
  }

  function secaoExtras() {
    const busca = h("input", { class: "input", type: "search", placeholder: "Buscar extra", "aria-label": "Buscar extra" });
    const corpoE = h("tbody");
    const desenharE = () => {
      const termo = busca.value.trim().toLowerCase();
      colocar(corpoE, 
        ...doc.extras
          .filter((e) => !termo || e.nome.toLowerCase().includes(termo))
          .map((e) =>
            h(
              "tr",
              {},
              h("td", {}, campoTexto({ valor: e.nome, desabilitado: !pode, maxLength: 100, "aria-label": "Nome do extra", aoMudar: (v) => ((e.nome = v), mudou()) })),
              h("td", {}, campoSelect({ valor: e.tipo, desabilitado: !pode, "aria-label": "Cobrança", opcoes: [["mensal", "Mensal"], ["avulso", "Avulso (uma vez)"]], aoMudar: (v) => ((e.tipo = v), mudou()) })),
              h("td", { class: "num-col" }, campoTempo({ valor: e.minutos, desabilitado: !pode, "aria-label": "Tempo", aoMudar: (v) => ((e.minutos = v), mudou()) })),
              h("td", { class: "num-col" }, campoNumero({ valor: e.valor, desabilitado: !pode, "aria-label": "Valor", aoMudar: (v) => ((e.valor = v ?? 0), mudou()) })),
              h("td", { class: "actions" }, pode ? h("button", { class: "btn btn-ghost btn-sm", type: "button", title: "Remover", onclick: () => ((doc.extras = doc.extras.filter((x) => x !== e)), mudou(), desenharE()) }, "✕") : null),
            ),
          ),
      );
      if (!corpoE.children.length) anexar(corpoE, h("tr", {}, h("td", { colspan: 5, class: "muted" }, termo ? "Nenhum extra encontrado." : "Nenhum extra cadastrado.")));
    };
    busca.addEventListener("input", desenharE);
    desenharE();
    return cartao(
      "Serviços extras",
      "Vendidos junto com o plano ou separados. Mensais somam no preço do plano; avulsos são cobrados uma vez.",
      h(
        "div",
        { class: "stack-sm" },
        doc.extras.length > 8 ? busca : null,
        h("div", { class: "table-wrap" }, h("table", { class: "edit-table compact" }, h("thead", {}, h("tr", {}, h("th", {}, "Extra"), h("th", {}, "Cobrança"), h("th", { class: "num-col" }, "Tempo (h:mm)"), h("th", { class: "num-col" }, "Valor (R$)"), h("th"))), corpoE)),
      ),
      pode
        ? h(
            "div",
            { class: "card-foot" },
            h("button", { class: "btn btn-sm", type: "button", onclick: () => (doc.extras.push({ id: novoId(), nome: "Novo extra", descricao: "", tipo: "mensal", minutos: 0, valor: 0 }), busca.value = "", mudou(), desenharE()) }, icon("plus"), "Adicionar extra"),
          )
        : null,
    );
  }

  function desenhar() {
    cartaoPlanos = secaoPlanos();
    colocar(corpo, secaoDados(), cartaoPlanos, secaoRegimes(), secaoCriterios(), secaoExtras());
  }

  async function salvar() {
    let normal;
    try {
      normal = validarTabela(doc);
      if (!nome.trim()) throw new Error("Informe o nome da tabela.");
    } catch (e) {
      return erro.mostrar(e.message);
    }
    try {
      const r = await api("/api/pricing", { action: "saveTable", id, revision: salvo.revision, name: nome, active: ativa, doc: normal });
      salvo = r.table;
      doc = clonar(salvo.doc);
      nome = salvo.name;
      ativa = salvo.active;
      erro.limpar();
      marcar(false);
      desenhar();
      barra.querySelector(".save-info .muted").textContent = infoAtualizacao(salvo.updatedBy, salvo.updatedAt);
      toast("Tabela salva.");
    } catch (e) {
      erro.mostrar(e.message);
    }
  }

  desenhar();
  // Sem medição ou sem acesso: o editor segue igual, sem sugestões.
  api("/api/pricing?time=1&months=6")
    .then((r) => {
      if (!r.result?.servicos.length || !cartaoPlanos?.isConnected) return;
      medido = r;
      const novo = secaoPlanos();
      cartaoPlanos.replaceWith(novo);
      cartaoPlanos = novo;
    })
    .catch(() => {});
}

function cartao(tituloTexto, descricao, ...conteudo) {
  const foot = conteudo.at(-1)?.classList?.contains("card-foot") ? conteudo.pop() : null;
  return h("section", { class: "card" }, h("div", { class: "card-body" }, h("div", {}, h("h2", {}, tituloTexto), descricao ? h("p", { class: "muted small" }, descricao) : null), ...conteudo), foot);
}

export { formatDateTime };
