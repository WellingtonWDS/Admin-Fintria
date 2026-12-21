// Módulo Propostas.
// #/m/propostas               lista
// #/m/propostas/nova          nova proposta
// #/m/propostas/nova/<empresa>/<plano>[/<preço>]   nova proposta já preenchida (Rentabilidade › Revisar planos)
// #/m/propostas/nova/lead/<id>   nova proposta com os dados do lead do CRM (fica ligada a ele)
// #/m/propostas/<id>          proposta (situação, link do cliente, documento)
// #/m/propostas/<id>/editar   editar o rascunho
import { api } from "../../api.js";
import { anexar, colocar, h, icon, registrarPendencias, toast } from "../../dom.js";
import { campoData } from "../datas.js";
import { etapas } from "../etapas.js";
import { formatarHoras, formatarMoeda, formatarNumero, porPeriodo, sufixoPreco, validarCustos, validarTabela } from "../../shared/precificacao.js";
import { SITUACOES_PROPOSTA, montarOferta, propostaVazia } from "../../shared/propostas.js";
import { hojeBrasil } from "../../shared/tarefas.js";
import { campoNumero, campoSelect, rotulo } from "../campos.js";
import { barraSalvar, clonar, erroBox, infoAtualizacao } from "../comum.js";
import { baixarPdf, dataBr, dataHoraBr, documentoProposta } from "../documentos.js";
import { avisosDoCalculo, camposDiagnostico, faixaPrecos } from "../precificacao/simulador.js";
import { badgeSituacao, camposCliente, copiar, empresasVisiveis, linkCliente } from "../vendas.js";

export async function renderPropostas(ctx) {
  const [id, sub, plano, preco] = ctx.rota || [];
  const area = h("div", { class: "stack" });
  anexar(ctx.page, area);
  const c = { ...ctx, area };
  if (id === "nova" && sub === "lead") return editor(c, null, { lead: plano });
  if (id === "nova") return editor(c, null, sub ? { empresa: sub, plano, preco } : null);
  if (id && sub === "editar") return editor(c, id);
  if (id) return detalhe(c, id);
  return lista(c);
}

// --------------------------------------------------------------------------- lista ---
async function lista({ area }) {
  let status = "todas";
  let busca = "";
  const corpo = h("div", { class: "stack" });
  const seg = h(
    "div",
    { class: "seg", role: "radiogroup", "aria-label": "Situação" },
    [["todas", "Todas"], ...SITUACOES_PROPOSTA].map(([k, t]) => {
      const r = h("input", { type: "radio", name: "prop-status", value: k, checked: k === status });
      r.addEventListener("change", () => {
        status = k;
        carregar();
      });
      return h("label", {}, r, h("span", {}, t));
    }),
  );
  const campoBusca = h("input", { class: "input", type: "search", placeholder: "Buscar cliente ou número", "aria-label": "Buscar" });
  let dados;
  campoBusca.addEventListener("input", () => {
    busca = campoBusca.value.trim().toLowerCase();
    desenhar();
  });
  const topo = h("div", { class: "toolbar" }, seg, h("div", { class: "grow" }, campoBusca));
  colocar(area, topo, corpo);

  async function carregar() {
    try {
      dados = await api(`/api/proposals?status=${status}`);
      desenhar();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  function desenhar() {
    if (dados.canEdit && !topo.querySelector(".btn-primary"))
      topo.append(h("a", { class: "btn btn-primary", href: "#/m/propostas/nova" }, icon("plus"), "Nova proposta"));
    const itens = dados.items.filter((p) => !busca || `${p.number} ${p.client.legalName} ${p.client.tradeName}`.toLowerCase().includes(busca));
    if (!itens.length) {
      colocar(corpo, h("div", { class: "card" }, h("div", { class: "empty" }, h("div", { class: "icon" }, icon("file")), h("h2", {}, "Nenhuma proposta"), h("p", {}, dados.canEdit ? "Crie uma proposta a partir de uma tabela de preço e do diagnóstico do cliente." : "Ainda não há propostas aqui."))));
      return;
    }
    colocar(
      corpo,
      h(
        "div",
        { class: "card table-wrap" },
        h(
          "table",
          { class: "table" },
          h("thead", {}, h("tr", {}, h("th", {}, "Nº"), h("th", {}, "Cliente"), h("th", {}, "Situação"), h("th", {}, "Planos"), h("th", {}, "Validade"), h("th", {}, "Criada"))),
          h(
            "tbody",
            {},
            itens.map((p) =>
              h(
                "tr",
                { class: "click", onclick: () => (location.hash = `#/m/propostas/${p.id}`) },
                h("td", {}, h("a", { href: `#/m/propostas/${p.id}` }, String(p.number))),
                h("td", {}, h("strong", {}, p.client.tradeName || p.client.legalName), p.company ? h("span", { class: "hint" }, `Empresa: ${p.company}`) : null),
                h("td", {}, badgeSituacao(SITUACOES_PROPOSTA, p.status, p.expired ? "vencida" : p.status === "enviada" && p.viewedAt ? "vista" : null)),
                h("td", { class: "small" }, p.plans.map((x) => (x.price == null ? x.name : `${x.name} ${formatarMoeda(x.price)}`)).join(" · ") || "—", p.decision?.planName ? h("span", { class: "hint" }, `Escolhido: ${p.decision.planName}`) : null),
                h("td", {}, dataBr(p.validUntil)),
                h("td", { class: "small" }, dataBr(p.createdAt), h("span", { class: "hint" }, p.createdBy || "")),
              ),
            ),
          ),
        ),
      ),
    );
  }
  await carregar();
}

// -------------------------------------------------------------------------- editor ---
// Proposta nova para um cliente que já existe: dados da empresa, tabela do plano atual,
// respostas do diagnóstico da última proposta dela (aceita, de preferência) e só o plano sugerido,
// sem implantação. Devolve o aviso mostrado no topo do editor.
async function preencherDaEmpresa(base, pre, empresas, ativas) {
  const e = empresas?.find((x) => x.id === pre.empresa);
  if (!e) return h("div", { class: "alert alert-warn" }, "A empresa da revisão de planos não foi encontrada. Preencha a proposta normalmente.");
  base.companyId = e.id;
  Object.assign(base.client, { kind: e.kind, document: e.document || "", legalName: e.legalName, tradeName: e.tradeName, taxRegime: e.taxRegime, segment: e.segment });
  let anterior = null;
  try {
    const itens = (await api("/api/proposals?status=todas")).items.filter((x) => x.companyId === e.id);
    itens.sort((a, b) => Number(b.status === "aceita") - Number(a.status === "aceita") || b.number - a.number);
    if (itens[0]) anterior = (await api(`/api/proposals?id=${itens[0].id}`)).proposal;
  } catch {
    anterior = null;
  }
  const tabelaId = [e.pricingTableId, anterior?.tableId].find((t) => t && ativas.some((x) => x.id === t));
  if (tabelaId) base.tableId = tabelaId;
  if (anterior && anterior.tableId === base.tableId && anterior.doc?.answers) base.answers = clonar(anterior.doc.answers);
  const preco = Number(pre.preco);
  base.offers = [{ planId: pre.plano, price: Number.isFinite(preco) && preco > 0 ? preco : null, setupPrice: 0 }];
  return h(
    "div",
    { class: "alert alert-ok" },
    `Proposta preenchida pela revisão de planos para ${e.tradeName || e.legalName}: plano sugerido, sem implantação (o cliente já está ativo). `,
    anterior && anterior.tableId === base.tableId
      ? `As respostas do diagnóstico vieram da proposta nº ${anterior.number}: confira se ainda valem.`
      : "Nenhuma proposta anterior desta empresa com esta tabela: preencha o diagnóstico.",
  );
}

// Proposta nova a partir de um lead do CRM: cliente, contato, nicho e faturamento estimado.
async function preencherDoLead(base, id) {
  let l;
  try {
    l = (await api(`/api/crm?id=${encodeURIComponent(id)}`)).lead;
  } catch (e) {
    return h("div", { class: "alert alert-warn" }, `Não foi possível carregar o lead: ${e.message}`);
  }
  const doc = l.document || "";
  Object.assign(base.client, { kind: doc.length === 11 ? "pf" : "pj", document: doc, legalName: l.name, contactName: l.contactName, email: l.email, phone: l.phone, segment: l.segment });
  if (l.revenue) base.answers.faturamento = Number(l.revenue);
  return h("div", { class: "alert alert-ok" }, `Proposta preenchida com os dados do lead nº ${l.number} (${l.name}). Ao salvar, ela fica ligada ao lead: enviada, ele vai para "Proposta enviada"; aceita, fecha como ganho.`);
}

async function editor({ area }, id, pre = null) {
  const [geral, atual, empresas] = await Promise.all([api("/api/pricing"), id ? api(`/api/proposals?id=${id}`) : null, empresasVisiveis()]);
  const salvo = atual?.proposal;
  if (salvo && salvo.status !== "rascunho") {
    location.hash = `#/m/propostas/${id}`;
    return;
  }
  let custos;
  try {
    custos = validarCustos(geral.costs.doc);
  } catch (e) {
    colocar(area, h("div", { class: "alert alert-warn" }, `Confira o Custo da hora na Precificação: ${e.message}`));
    return;
  }
  const ativas = geral.tables.filter((t) => t.active || t.id === salvo?.tableId);
  if (!ativas.length) {
    colocar(area, h("div", { class: "card" }, h("div", { class: "empty" }, h("h2", {}, "Nenhuma tabela de preço ativa"), h("p", {}, "Crie ou ative uma tabela na Precificação."))));
    return;
  }
  const inicial = salvo
    ? { client: salvo.client, companyId: salvo.companyId, tableId: salvo.tableId, validUntil: salvo.validUntil, ...salvo.doc }
    : { ...propostaVazia(hojeBrasil()), tableId: ativas[0].id };
  const avisoRevisao = !salvo && pre ? await (pre.lead ? preencherDoLead(inicial, pre.lead) : preencherDaEmpresa(inicial, pre, empresas, ativas)) : null;
  const leadId = !salvo && pre?.lead ? pre.lead : null;
  let p = clonar(inicial);
  let tabela = null;
  const erro = erroBox();
  const blocoCliente = h("div", { class: "stack-sm" });
  const blocoDiag = h("div", { class: "stack-sm" });
  const blocoPlanos = h("div", { class: "stack" });
  const blocoCondicoes = h("div", { class: "card" });
  const faixa = h("div", { class: "price-strip", "aria-live": "polite" });
  const barra = barraSalvar({ podeEditar: true, aoSalvar: salvar, aoDescartar: () => ((p = clonar(inicial)), montar()), info: salvo ? infoAtualizacao(salvo.updatedBy, salvo.updatedAt) : "Proposta nova" });
  const mudou = () => {
    barra.marcar(true);
    calcular();
  };
  registrarPendencias(() => barra.sujo());

  async function carregarTabela() {
    colocar(blocoDiag, h("p", { class: "muted" }, "Carregando…"));
    try {
      tabela = validarTabela((await api(`/api/pricing?table=${p.tableId}`)).table.doc);
    } catch (e) {
      tabela = null;
      colocar(blocoDiag, h("div", { class: "alert alert-error" }, e.message));
      return;
    }
    // Planos que não existem nesta tabela saem da oferta.
    p.offers = p.offers.filter((o) => tabela.planos.some((x) => x.id === o.planId));
    if (!p.offers.length) p.offers = tabela.planos.map((x) => ({ planId: x.id, price: null, setupPrice: null }));
    colocar(blocoDiag, ...camposDiagnostico(tabela, p.answers, mudou));
    montarCondicoes();
    calcular();
  }

  function montar() {
    const empresaSel = empresas?.length
      ? rotulo(
          "Empresa já cadastrada (opcional)",
          campoSelect({
            valor: p.companyId ?? "",
            opcoes: [["", "Cliente novo"], ...empresas.map((e) => [e.id, e.tradeName || e.legalName])],
            aoMudar: (v) => {
              p.companyId = v || null;
              const e = empresas.find((x) => x.id === v);
              if (e) Object.assign(p.client, { kind: e.kind, document: e.document || "", legalName: e.legalName, tradeName: e.tradeName, taxRegime: e.taxRegime, segment: e.segment });
              barra.marcar(true);
              montar();
            },
          }),
          "Liga a proposta a uma empresa que já é cliente (novo serviço, reajuste…).",
        )
      : null;
    colocar(blocoCliente, empresaSel, ...camposCliente(p.client, () => barra.marcar(true)));
    carregarTabela();
  }

  // Desconto, plano recomendado e parcelas (estes valem para todos os planos oferecidos).
  function montarCondicoes() {
    const oferecidos = tabela.planos.filter((x) => p.offers.some((o) => o.planId === x.id));
    const padrao = tabela.planos.find((x) => x.recomendado);
    const desconto = campoNumero({
      valor: p.discountPct,
      nulo: true,
      placeholder: "0,00",
      aoMudar: (v) => {
        p.discountPct = v;
        mudou();
      },
    });
    const parcelas = campoSelect({
      valor: p.installments || 1,
      opcoes: Array.from({ length: 24 }, (_, i) => [i + 1, i ? `${i + 1}x` : "À vista (1x)"]),
      aoMudar: (v) => {
        p.installments = Number(v);
        mudou();
      },
    });
    colocar(
      blocoCondicoes,
      h(
        "div",
        { class: "card-body" },
        h(
          "div",
          { class: "two" },
          rotulo("Desconto (%)", desconto, "O cliente vê o valor cheio riscado e o valor com desconto."),
          rotulo(
            "Plano recomendado",
            campoSelect({
              valor: p.recommendedPlanId ?? "",
              opcoes: [["", padrao ? `O da tabela (${padrao.nome})` : "Nenhum"], ...oferecidos.map((x) => [x.id, x.nome])],
              aoMudar: (v) => {
                p.recommendedPlanId = v || null;
                mudou();
              },
            }),
          ),
        ),
        tabela.modalidade === "projeto"
          ? rotulo("Pagamento do projeto", parcelas, "Parcelas iguais. Viram as parcelas do contrato (vencimentos definidos lá) e, na assinatura, receitas na Rentabilidade.")
          : null,
      ),
    );
  }

  // Faixa de preços (fixa no topo em telas estreitas): só os planos oferecidos, com o preço oferecido.
  function atualizarFaixa() {
    if (!tabela) return;
    const oferta = montarOferta(custos, tabela, p);
    faixaPrecos(faixa, oferta.public.planos.map((x) => ({ nome: x.nome, preco: x.preco, recomendado: x.recomendado })));
  }

  function calcular() {
    if (!tabela) return;
    const oferta = montarOferta(custos, tabela, {
      ...p,
      offers: tabela.planos.map((x) => {
        const o = p.offers.find((y) => y.planId === x.id);
        return { planId: x.id, price: o?.price ?? null, setupPrice: o?.setupPrice ?? null };
      }),
    });
    const pend = oferta.internal.pendentes;
    atualizarFaixa();
    colocar(
      blocoPlanos,
      ...avisosDoCalculo(pend, oferta.internal.foraDasFaixas),
      tabela.planos.map((plano, i) => {
        const pub = oferta.public.planos[i];
        const int = oferta.internal.planos[i];
        const oferecido = p.offers.find((o) => o.planId === plano.id);
        const marca = h("input", {
          type: "checkbox",
          checked: !!oferecido,
          onchange: (e) => {
            if (e.target.checked) p.offers = tabela.planos.filter((x) => x.id === plano.id || p.offers.some((o) => o.planId === x.id)).map((x) => p.offers.find((o) => o.planId === x.id) || { planId: x.id, price: null, setupPrice: null });
            else p.offers = p.offers.filter((o) => o.planId !== plano.id);
            montarCondicoes();
            mudou();
          },
        });
        const ajuste = campoNumero({
          valor: oferecido?.price ?? null,
          nulo: true,
          placeholder: formatarNumero(int.precoCalculado, 2),
          desabilitado: !oferecido,
          aoMudar: (v) => {
            const o = p.offers.find((x) => x.planId === plano.id);
            if (o) o.price = v;
            barra.marcar(true);
            atualizarFaixa();
            mostrarImplCalculada();
            const novo = montarOferta(custos, tabela, { ...p, offers: [{ planId: plano.id, price: v }] }).internal.planos[0];
            situacao.replaceWith((situacao = badge(novo)));
            margemOferecida.textContent = textoMargem(novo);
          },
        });
        const textoMargem = (x) => `Vazio = preço calculado. Margem neste preço: ${formatarNumero(x.margemPct, 1)}%.`;
        const margemOferecida = h("span", {}, textoMargem(int));
        const implCalculada = h("span");
        const mostrarImplCalculada = () => {
          const o = p.offers.find((x) => x.planId === plano.id);
          const calc = montarOferta(custos, tabela, { ...p, offers: [{ planId: plano.id, price: o?.price ?? null, setupPrice: null }] }).internal.planos[0];
          implCalculada.textContent = `Calculada: ${formatarMoeda(calc.implantacaoCalculada)}. Vazio = calculada; 0 = isenta.`;
        };
        mostrarImplCalculada();
        const ajusteImpl = campoNumero({
          valor: oferecido?.setupPrice ?? null,
          nulo: true,
          placeholder: formatarNumero(int.implantacaoCalculada, 2),
          desabilitado: !oferecido,
          aoMudar: (v) => {
            const o = p.offers.find((x) => x.planId === plano.id);
            if (o) o.setupPrice = v;
            barra.marcar(true);
          },
        });
        let situacao = badge(int);
        return h(
          "div",
          { class: `card offer-edit${oferecido ? "" : " off"}${pub.recomendado ? " recommended" : ""}` },
          h(
            "div",
            { class: "card-body" },
            h("div", { class: "row between" }, h("label", { class: "switch" }, marca, h("strong", {}, plano.nome)), pub.recomendado ? h("span", { class: "badge badge-brand" }, "Recomendado") : null),
            h(
              "div",
              { class: "two" },
              h("div", { class: "stack-sm" }, h("span", { class: "muted small" }, "Preço calculado"), h("div", { class: "price" }, formatarMoeda(int.precoCalculado), h("small", {}, sufixoPreco(tabela.modalidade))), h("span", { class: "hint" }, `${formatarHoras(int.minutos)} ${porPeriodo(tabela.modalidade)}`), int.minutos > 0 ? h("span", { class: "hint", title: "Tempo × hora mínima + valores fixos" }, `Mínimo ${formatarMoeda(int.precoMinimo)} · margem ${formatarNumero(int.margemMinimaPct, 1)}%`) : null),
              rotulo("Preço oferecido (R$)", ajuste, margemOferecida),
            ),
            tabela.modalidade === "projeto" ? null : h("div", { class: "two" }, rotulo("Implantação oferecida (R$)", ajusteImpl, implCalculada), h("span", { class: "hint" }, `Tempo da implantação: ${formatarHoras(int.implantacaoMinutos)}`)),
            pub.precoCheio ? h("p", { class: "hint" }, `Com ${formatarNumero(p.discountPct, 2)}% de desconto: ${formatarMoeda(pub.preco)}${sufixoPreco(tabela.modalidade)}`) : null,
            situacao,
            pub.servicos.length ? h("p", { class: "hint" }, pub.servicos.map((s) => s.nome).join(" · ")) : null,
          ),
        );
      }),
      oferta.public.avulsos.length ? h("p", { class: "muted small" }, `Avulsos (cobrança única): ${oferta.public.avulsos.map((a) => `${a.descricao} ${formatarMoeda(a.preco)}`).join(" · ")}`) : null,
      h("p", { class: "muted small" }, `Hora mínima ${formatarMoeda(oferta.internal.horaMinima)} · hora de venda ${formatarMoeda(oferta.internal.horaVenda)}.`),
    );
  }
  const badge = (int) =>
    int.situacao === "abaixo"
      ? h("span", { class: "badge badge-danger" }, "Abaixo da hora mínima")
      : int.situacao === "sem-horas"
        ? h("span", { class: "badge badge-off" }, "Sem tempo cadastrado")
        : h("span", { class: "badge badge-ok" }, "Acima da hora mínima");

  async function salvar() {
    erro.limpar();
    try {
      const r = await api("/api/proposals", { action: "save", id: salvo?.id ?? null, revision: salvo?.revision ?? null, proposal: p, leadId });
      barra.marcar(false);
      registrarPendencias(null);
      toast("Proposta salva.");
      location.hash = `#/m/propostas/${r.proposal.id}`;
    } catch (e) {
      erro.mostrar(e.message);
    }
  }

  const tabelaSel = campoSelect({
    valor: p.tableId,
    opcoes: ativas.map((t) => [t.id, t.name]),
    aoMudar: (v) => {
      p.tableId = v;
      p.answers = { regimeId: null, faturamento: null, criterios: {}, extras: [] };
      p.offers = [];
      barra.marcar(true);
      carregarTabela();
    },
  });
  const validade = h("input", { class: "input", type: "date", value: p.validUntil, onchange: (e) => ((p.validUntil = e.target.value), barra.marcar(true)) });
  const intro = h("textarea", { class: "input", rows: 4, maxlength: 4000, placeholder: "Apresentação para o cliente (opcional)", oninput: (e) => ((p.intro = e.target.value), barra.marcar(true)) }, p.intro);
  const cond = h("textarea", { class: "input", rows: 3, maxlength: 4000, placeholder: "Ex.: início em até 15 dias após o aceite; pagamento por boleto. (Desconto e parcelas ficam em Diagnóstico e planos.)", oninput: (e) => ((p.conditions = e.target.value), barra.marcar(true)) }, p.conditions);

  colocar(
    area,
    h("a", { class: "muted small back", href: salvo ? `#/m/propostas/${salvo.id}` : "#/m/propostas" }, salvo ? `‹ Proposta nº ${salvo.number}` : "‹ Propostas"),
    h("div", { class: "section-head" }, h("h2", {}, salvo ? `Proposta nº ${salvo.number} (rascunho)` : "Nova proposta")),
    avisoRevisao,
    erro.el,
    etapas([
      { titulo: "Cliente", el: h("section", { class: "card form-wide" }, h("div", { class: "card-body" }, h("h2", {}, "Cliente"), blocoCliente)) },
      {
        titulo: "Diagnóstico e planos",
        el: h(
          "div",
          { class: "split split-sim" },
          faixa,
          h("section", { class: "card" }, h("div", { class: "card-body" }, h("h2", {}, "Diagnóstico"), rotulo("Tabela de preço", tabelaSel), blocoDiag)),
          h("div", { class: "stack sim-sticky" }, h("h2", { class: "small-title" }, "Planos oferecidos"), blocoCondicoes, blocoPlanos),
        ),
      },
      {
        titulo: "Textos e validade",
        el: h(
          "section",
          { class: "card form-wide" },
          h("div", { class: "card-body" }, h("h2", {}, "Textos e validade"), rotulo("Válida até", campoData(validade, { sentido: "futuro", ponta: "fim" })), rotulo("Apresentação", intro), rotulo("Condições", cond), h("p", { class: "muted small" }, "Depois de salvar, a proposta abre com o link do cliente e a opção de enviar.")),
        ),
      },
    ]).el,
    barra.barra,
  );
  montar();
}

// ------------------------------------------------------------------------- detalhe ---
async function detalhe({ area }, id) {
  let r;
  const carregar = async () => {
    r = await api(`/api/proposals?id=${id}`);
    desenhar();
  };
  const acao = async (corpo, msg) => {
    try {
      const x = await api("/api/proposals", corpo);
      if (msg) toast(msg);
      if (x.proposal && x.proposal.id !== id) location.hash = `#/m/propostas/${x.proposal.id}`;
      else await carregar();
    } catch (e) {
      toast(e.message, "error");
    }
  };

  function desenhar() {
    const p = r.proposal;
    const link = p.token ? linkCliente("proposta", p.token) : null;
    const botoes = [];
    if (p.canEdit) {
      if (p.status === "rascunho") {
        botoes.push(h("a", { class: "btn btn-sm", href: `#/m/propostas/${p.id}/editar` }, icon("edit"), "Editar"));
        botoes.push(
          h(
            "button",
            { class: "btn btn-primary btn-sm", type: "button", onclick: () => confirm("Enviar a proposta? Os preços ficam fixos e é criado o link para o cliente.") && acao({ action: "send", id: p.id, revision: p.revision }, "Proposta enviada. Copie o link para o cliente.") },
            "Enviar",
          ),
        );
      }
      if (p.status === "enviada") {
        botoes.push(h("button", { class: "btn btn-primary btn-sm", type: "button", onclick: () => copiar(link) }, icon("copy"), "Copiar link"));
        if (r.emailReady && p.client.email)
          botoes.push(h("button", { class: "btn btn-sm", type: "button", onclick: () => acao({ action: "email", id: p.id }, `Link enviado para ${p.client.email}.`) }, "Enviar por e-mail"));
        botoes.push(h("a", { class: "btn btn-sm", href: link, target: "_blank", rel: "noopener" }, icon("external"), "Ver como o cliente"));
        botoes.push(h("button", { class: "btn btn-sm", type: "button", onclick: () => confirm("Voltar para rascunho? O link atual deixa de funcionar.") && acao({ action: "status", id: p.id, revision: p.revision, status: "rascunho" }) }, "Voltar para rascunho"));
      }
      if (p.status === "aceita" && r.proposal.canContract)
        botoes.push(
          h(
            "button",
            {
              class: "btn btn-primary btn-sm",
              type: "button",
              onclick: async () => {
                try {
                  const x = await api("/api/contracts", { action: "fromProposal", proposal: p.id });
                  location.hash = `#/m/contratos/${x.contract.id}/editar`;
                } catch (e) {
                  toast(e.message, "error");
                }
              },
            },
            icon("signature"),
            "Criar contrato",
          ),
        );
      botoes.push(h("button", { class: "btn btn-sm", type: "button", onclick: () => acao({ action: "duplicate", id: p.id }, "Cópia criada em rascunho.") }, "Duplicar"));
      if (!["aceita", "cancelada"].includes(p.status))
        botoes.push(h("button", { class: "btn btn-sm btn-danger", type: "button", onclick: () => confirm("Cancelar esta proposta? O link deixa de funcionar.") && acao({ action: "status", id: p.id, revision: p.revision, status: "cancelada" }, "Proposta cancelada.") }, "Cancelar"));
    }
    // Quem só vê Propostas não recebe os valores (nem o documento, que os traz).
    const doc = p.valuesHidden
      ? h("p", { class: "alert alert-info" }, "Os valores e o documento da proposta ficam visíveis só para quem edita Propostas.")
      : documentoProposta(
          { number: p.number, client: p.client, validUntil: p.validUntil, intro: p.doc.intro, conditions: p.doc.conditions, offer: p.snapshot.public, from: { name: p.createdBy } },
          { destaque: p.status === "aceita" ? p.decision?.planId : null },
        );
    if (!p.valuesHidden)
      botoes.push(h("button", { class: "btn btn-sm", type: "button", onclick: () => baixarPdf(doc, `Proposta ${p.number} - ${p.client.tradeName || p.client.legalName}`) }, icon("download"), "Baixar PDF"));

    const d = p.decision;
    const internos = p.snapshot?.internal?.planos || [];
    colocar(
      area,
      h("a", { class: "muted small back no-print", href: "#/m/propostas" }, "‹ Propostas"),
      h(
        "div",
        { class: "section-head no-print" },
        h("div", {}, h("h2", {}, `Proposta nº ${p.number} — ${p.client.tradeName || p.client.legalName}`), h("p", { class: "row" }, badgeSituacao(SITUACOES_PROPOSTA, p.status, p.expired ? "vencida" : null), h("span", { class: "muted small" }, `Tabela: ${p.tableName || "—"}`))),
        h("div", { class: "row" }, botoes),
      ),
      link ? h("div", { class: "card no-print" }, h("div", { class: "card-body row" }, h("span", { class: "muted small" }, "Link do cliente:"), h("code", { class: "inbox-address grow" }, link))) : null,
      h(
        "div",
        { class: "card no-print" },
        h(
          "div",
          { class: "card-body" },
          h(
            "dl",
            { class: "kv" },
            h("dt", {}, "Criada"),
            h("dd", {}, `${dataHoraBr(p.createdAt)} por ${p.createdBy || "—"}`),
            p.sentAt ? [h("dt", {}, "Enviada"), h("dd", {}, dataHoraBr(p.sentAt))] : null,
            p.status === "enviada" || p.viewedAt ? [h("dt", {}, "Visualizações"), h("dd", {}, p.viewCount ? `${p.viewCount} (primeira em ${dataHoraBr(p.viewedAt)})` : "O cliente ainda não abriu o link.")] : null,
            d
              ? [
                  h("dt", {}, p.status === "aceita" ? "Aceita" : "Recusada"),
                  h(
                    "dd",
                    {},
                    `${dataHoraBr(p.decidedAt)} por ${d.name}${d.email ? ` (${d.email})` : ""}`,
                    d.planName ? h("strong", {}, ` · plano ${d.planName}`, d.price == null ? "" : `, ${formatarMoeda(d.price)}${sufixoPreco(p.snapshot?.public?.modalidade)}`) : null,
                    d.reason ? h("span", { class: "hint" }, `Motivo: ${d.reason}`) : null,
                    h("span", { class: "hint" }, `IP ${d.ip}`),
                  ),
                ]
              : null,
            p.company ? [h("dt", {}, "Empresa"), h("dd", {}, h("a", { href: `#/m/empresas/${p.companyId}` }, p.company))] : null,
            p.contracts.length ? [h("dt", {}, "Contratos"), h("dd", { class: "row" }, p.contracts.map((c) => h("a", { href: `#/m/contratos/${c.id}` }, `nº ${c.number} (${c.status})`)))] : null,
          ),
          internos.length
            ? h(
                "details",
                {},
                h("summary", {}, "Margens (só a equipe vê)"),
                h(
                  "table",
                  { class: "mini-table" },
                  h("thead", {}, h("tr", {}, h("th", {}, "Plano"), h("th", { class: "num-col" }, "Oferecido"), h("th", { class: "num-col" }, "Calculado"), h("th", { class: "num-col" }, "Implantação"), h("th", { class: "num-col" }, "Tempo"), h("th", { class: "num-col" }, "Margem"), h("th", {}, ""))),
                  h(
                    "tbody",
                    {},
                    internos.map((x, i) =>
                      h(
                        "tr",
                        {},
                        h("td", {}, p.snapshot.public.planos[i]?.nome),
                        h("td", { class: "num-col" }, formatarMoeda(p.snapshot.public.planos[i]?.preco)),
                        h("td", { class: "num-col" }, formatarMoeda(x.precoCalculado)),
                        h(
                          "td",
                          { class: "num-col" },
                          formatarMoeda(p.snapshot.public.planos[i]?.implantacao ?? 0),
                          x.implantacaoAjustada ? h("span", { class: "hint" }, `calculada ${formatarMoeda(x.implantacaoCalculada)}`) : null,
                        ),
                        h("td", { class: "num-col" }, formatarHoras(x.minutos)),
                        h("td", { class: "num-col" }, `${formatarNumero(x.margemPct, 1)}%`),
                        h("td", {}, x.situacao === "abaixo" ? h("span", { class: "badge badge-danger" }, "Abaixo da hora mínima") : null),
                      ),
                    ),
                  ),
                ),
              )
            : null,
        ),
      ),
      doc,
    );
  }
  await carregar();
}
