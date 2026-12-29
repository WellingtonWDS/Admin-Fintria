// Módulo Contratos.
// #/m/contratos               lista
// #/m/contratos/novo          novo contrato
// #/m/contratos/<id>          contrato (situação, link do cliente, texto)
// #/m/contratos/<id>/editar   editar o rascunho
// #/m/contratos/modelos       modelos de contrato
// #/m/contratos/contratada    dados da Fintria que entram no contrato
// #/m/contratos/reajustes     reajustes anuais a fazer e projetos terminando
import { api } from "../../api.js";
import { anexar, colocar, h, icon, registrarPendencias, toast } from "../../dom.js";
import { campoData } from "../datas.js";
import { etapas } from "../etapas.js";
import { formatarMoeda, validarTabela } from "../../shared/precificacao.js";
import {
  CAMPOS,
  COBRANCAS,
  GATILHOS_PARCELA,
  MAX_PARCELAS,
  SITUACOES_CONTRATO,
  camposDesconhecidos,
  camposDoContrato,
  contratadaVazia,
  contratoVazio,
  montarContrato,
  pendenciasDaContratada,
  pendenciasDoContrato,
  modeloPadrao,
  problemaDoModelo,
  formatarPercentual,
  parcelasDoProjeto,
  valorReajustado,
  vencimentoDaParcela,
} from "../../shared/contratos.js";
import { hojeBrasil } from "../../shared/tarefas.js";
import { campoNumero, campoSelect, campoTexto, rotulo } from "../campos.js";
import { barraSalvar, clonar, erroBox, infoAtualizacao } from "../comum.js";
import { dataBr, dataHoraBr, documentoContrato, imprimir, trilhaDoAceite } from "../documentos.js";
import { badgeSituacao, camposCliente, copiar, empresasVisiveis, linkCliente } from "../vendas.js";
import { cartaoHandoff } from "../tarefas/handoff.js";
import { blocoContaAzul, renderContaAzul } from "./contaazul.js";

const ABAS = [
  ["", "Contratos"],
  ["reajustes", "Reajustes e projetos"],
  ["modelos", "Modelos"],
  ["contratada", "Dados da contratada"],
];

export async function renderContratos(ctx) {
  const [id, sub] = ctx.rota || [];
  const area = h("div", { class: "stack" });
  anexar(ctx.page, area);
  const c = { ...ctx, area };
  if (id === "novo") return editor(c, null);
  if (id && sub === "editar") return editor(c, id);
  if (id && id !== "modelos" && id !== "contratada" && id !== "reajustes" && id !== "contaazul") return detalhe(c, id);
  colocar(
    area,
    h(
      "nav",
      { class: "tabs no-print", "aria-label": "Seções" },
      [...ABAS, ...(ctx.user.isAdmin ? [["contaazul", "Conta Azul"]] : [])].map(([k, t]) => h("a", { class: `tab${(id || "") === k ? " active" : ""}`, href: `#/m/contratos${k ? `/${k}` : ""}`, "aria-current": (id || "") === k ? "page" : null }, t)),
    ),
  );
  const corpo = h("div", { class: "stack" });
  anexar(area, corpo);
  const c2 = { ...c, area: corpo };
  if (id === "modelos") return modelos(c2);
  if (id === "contratada") return contratada(c2);
  if (id === "reajustes") return reajustes(c2);
  if (id === "contaazul" && ctx.user.isAdmin) return renderContaAzul(c2, sub);
  return lista(c2);
}

// --------------------------------------------------------------------------- lista ---
async function lista({ area }) {
  let status = "todos";
  const corpo = h("div", { class: "stack" });
  const seg = h(
    "div",
    { class: "seg", role: "radiogroup", "aria-label": "Situação" },
    [["todos", "Todos"], ...SITUACOES_CONTRATO].map(([k, t]) => {
      const r = h("input", { type: "radio", name: "ctr-status", value: k, checked: k === status });
      r.addEventListener("change", () => {
        status = k;
        carregar();
      });
      return h("label", {}, r, h("span", {}, t));
    }),
  );
  const topo = h("div", { class: "toolbar" }, h("div", { class: "grow" }, seg));
  colocar(area, topo, corpo);

  async function carregar() {
    let dados;
    try {
      dados = await api(`/api/contracts?status=${status}`);
    } catch (e) {
      toast(e.message, "error");
      return;
    }
    if (dados.canEdit && !topo.querySelector(".btn-primary")) topo.append(h("a", { class: "btn btn-primary", href: "#/m/contratos/novo" }, icon("plus"), "Novo contrato"));
    if (!dados.items.length) {
      colocar(
        corpo,
        h("div", { class: "card" }, h("div", { class: "empty" }, h("div", { class: "icon" }, icon("signature")), h("h2", {}, "Nenhum contrato"), h("p", {}, "Crie um contrato a partir de uma proposta aceita ou do zero."))),
      );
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
          h("thead", {}, h("tr", {}, h("th", {}, "Nº"), h("th", {}, "Cliente"), h("th", {}, "Situação"), h("th", {}, "Plano"), h("th", {}, "Início"), h("th", {}, "Proposta"))),
          h(
            "tbody",
            {},
            dados.items.map((c) =>
              h(
                "tr",
                { class: "click", onclick: () => (location.hash = `#/m/contratos/${c.id}`) },
                h("td", {}, h("a", { href: `#/m/contratos/${c.id}` }, String(c.number))),
                h("td", {}, h("strong", {}, c.client?.tradeName || c.client?.legalName || "—"), c.company ? h("span", { class: "hint" }, `Empresa: ${c.company}`) : null),
                h("td", {}, badgeSituacao(SITUACOES_CONTRATO, c.status, c.status === "enviado" && c.viewedAt ? "visto" : null)),
                h("td", { class: "small" }, c.terms?.planName || "—", c.terms?.monthly ? h("span", { class: "hint" }, `${formatarMoeda(c.terms.monthly)}${projeto(c.terms) ? " pelo projeto" : "/mês"}`) : null),
                h("td", {}, dataBr(c.terms?.startDate)),
                h("td", {}, c.proposalId ? h("a", { href: `#/m/propostas/${c.proposalId}`, onclick: (e) => e.stopPropagation() }, `nº ${c.proposalNumber}`) : "—"),
              ),
            ),
          ),
        ),
      ),
    );
  }
  await carregar();
}

const projeto = (t) => t?.billing === "projeto";
const somaParcelas = (lista) => Math.round(lista.reduce((s, x) => s + (Number(x.amount) || 0), 0) * 100) / 100;

// -------------------------------------------------------------------------- editor ---
async function editor({ area }, id) {
  const [setup, atual, empresas, precos] = await Promise.all([
    api("/api/contracts?setup=1"),
    id ? api(`/api/contracts?id=${id}`) : null,
    empresasVisiveis(),
    api("/api/pricing").catch(() => null),
  ]);
  const salvo = atual?.contract;
  if (salvo && salvo.status !== "rascunho") {
    location.hash = `#/m/contratos/${id}`;
    return;
  }
  const base = contratoVazio();
  const modelosAtivos = setup.templates.filter((t) => t.active || t.id === salvo?.templateId);
  const inicial = salvo
    ? {
        ...base,
        proposalId: salvo.proposalId,
        companyId: salvo.companyId,
        templateId: salvo.templateId,
        client: { ...base.client, ...salvo.doc.client, address: { ...base.client.address, ...salvo.doc.client?.address } },
        signer: { ...base.signer, ...salvo.doc.signer },
        terms: { ...base.terms, ...salvo.doc.terms },
      }
    : { ...base, templateId: modeloPadrao(setup.templates) };
  let c = clonar(inicial);
  const erro = erroBox();
  const blocoCliente = h("div", { class: "stack-sm" });
  const blocoTermos = h("div", { class: "stack-sm" });
  const previa = h("div", { class: "stack" });
  const { barra, marcar, sujo } = barraSalvar({
    podeEditar: true,
    aoSalvar: salvar,
    aoDescartar: () => {
      c = clonar(inicial);
      montar();
    },
    info: salvo ? infoAtualizacao(salvo.updatedBy, salvo.updatedAt) : "Contrato novo",
  });
  registrarPendencias(sujo);
  let tempo;
  const mudou = () => {
    marcar(true);
    clearTimeout(tempo);
    tempo = setTimeout(desenharPrevia, 250);
  };

  async function escolherEmpresa(v) {
    c.companyId = v || null;
    if (v) {
      try {
        const e = (await api(`/api/companies?id=${v}`)).company;
        const contato = (e.contacts || []).find((x) => x.main) || (e.contacts || [])[0];
        c.client = {
          ...c.client,
          kind: e.kind,
          document: e.document || "",
          legalName: e.legalName,
          tradeName: e.tradeName || "",
          taxRegime: e.taxRegime,
          segment: e.segment || "",
          address: { ...base.client.address, ...e.address },
        };
        if (contato && !c.signer.name) c.signer = { name: contato.name || "", email: contato.email || "" };
      } catch (err) {
        toast(err.message, "error");
      }
    }
    marcar(true);
    montar();
  }

  function montarTermos() {
    const t = c.terms;
    const set = (k) => (v) => {
      t[k] = v;
      mudou();
    };
    const tabelas = precos?.tables?.filter((x) => x.active || x.id === t.tableId) || [];
    const planoSel = h("div");
    const servicos = h(
      "textarea",
      { class: "input", rows: 5, maxlength: 4000, oninput: (e) => ((t.services = e.target.value.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 60)), mudou()) },
      t.services.join("\n"),
    );
    async function carregarPlanos() {
      if (!t.tableId) return colocar(planoSel);
      try {
        const tab = validarTabela((await api(`/api/pricing?table=${t.tableId}`)).table.doc);
        const nomes = new Map(tab.servicos.map((s) => [s.id, s.nome]));
        colocar(
          planoSel,
          rotulo(
            "Plano da tabela",
            campoSelect({
              valor: t.planId ?? "",
              opcoes: [["", "—"], ...tab.planos.map((p) => [p.id, p.nome])],
              aoMudar: (v) => {
                const p = tab.planos.find((x) => x.id === v);
                t.planId = v || null;
                if (p) {
                  t.planName = p.nome;
                  t.services = p.servicos.map((s) => nomes.get(s.servicoId)).filter(Boolean);
                  servicos.value = t.services.join("\n");
                  nome.value = t.planName;
                }
                mudou();
              },
            }),
            "Preenche o nome e os serviços. O valor continua o da proposta.",
          ),
        );
      } catch {
        colocar(planoSel);
      }
    }
    const nome = campoTexto({ valor: t.planName, aoMudar: set("planName"), maxlength: 120 });
    const parcelasEl = h("div", { class: "stack-sm" });
    function desenharParcelas() {
      if (!projeto(t)) return;
      t.installments = t.installments || [];
      const lista = t.installments;
      const alterar = () => {
        mudou();
        desenharParcelas();
      };
      const linhas = lista.map((x, i) =>
        h(
          "div",
          { class: "row" },
          h("span", { class: "muted small" }, `${i + 1}ª`),
          campoSelect({
            valor: x.trigger || "data",
            opcoes: GATILHOS_PARCELA,
            "aria-label": `Quando vence a parcela ${i + 1}`,
            aoMudar: (v) => {
              x.trigger = v;
              if (v === "etapa" && !x.stage) x.stage = i + 1;
              alterar();
            },
          }),
          (x.trigger || "data") === "etapa"
            ? campoNumero({ valor: x.stage, casas: 0, nulo: true, "aria-label": `Etapa da parcela ${i + 1}`, placeholder: "Etapa", aoMudar: (v) => ((x.stage = v), mudou()) })
            : (x.trigger || "data") === "data"
              ? campoData(h("input", { class: "input", type: "date", value: x.dueDate || "", "aria-label": `Vencimento da parcela ${i + 1}`, onchange: (e) => ((x.dueDate = e.target.value || null), alterar()) }))
              : null,
          campoNumero({ valor: x.amount, nulo: true, "aria-label": `Valor da parcela ${i + 1}`, aoMudar: (v) => ((x.amount = v), mudou(), resumo()) }),
          h("button", { class: "btn btn-sm btn-ghost", type: "button", title: "Tirar a parcela", onclick: () => (lista.splice(i, 1), alterar()) }, icon("trash")),
        ),
      );
      const info = h("p", { class: "hint" });
      function resumo() {
        if (!lista.length) info.textContent = t.monthly ? `Parcela única de ${formatarMoeda(t.monthly)} na data de início.` : "Sem parcelas: o valor vence na data de início.";
        else {
          const soma = somaParcelas(lista);
          info.textContent = `Soma das parcelas: ${formatarMoeda(soma)}${t.monthly && Math.abs(soma - t.monthly) >= 0.005 ? ` — diferente do valor do projeto (${formatarMoeda(t.monthly)})` : ""}.`;
        }
      }
      resumo();
      colocar(
        parcelasEl,
        linhas,
        info,
        h(
          "div",
          { class: "row" },
          lista.length < MAX_PARCELAS
            ? h(
                "button",
                { class: "btn btn-sm", type: "button", onclick: () => (lista.push(lista.length ? { trigger: "etapa", stage: lista.length + 1, dueDate: null, amount: null } : { trigger: "assinatura", stage: null, dueDate: null, amount: null }), alterar()) },
                icon("plus"),
                "Adicionar parcela",
              )
            : null,
          t.monthly
            ? h(
                "button",
                {
                  class: "btn btn-sm btn-ghost",
                  type: "button",
                  onclick: () => {
                    const metade = Math.round((t.monthly / 2) * 100) / 100;
                    t.installments = [
                      { trigger: "assinatura", stage: null, dueDate: null, amount: metade },
                      { trigger: "etapa", stage: 3, dueDate: null, amount: Math.round((t.monthly - metade) * 100) / 100 },
                    ];
                    alterar();
                  },
                },
                "Dividir em 50% / 50%",
              )
            : null,
        ),
      );
    }
    desenharParcelas();
    colocar(
      blocoTermos,
      tabelas.length
        ? h(
            "div",
            { class: "two" },
            rotulo(
              "Tabela (opcional)",
              campoSelect({
                valor: t.tableId ?? "",
                opcoes: [["", "—"], ...tabelas.map((x) => [x.id, x.name])],
                aoMudar: (v) => {
                  t.tableId = v || null;
                  t.planId = null;
                  mudou();
                  carregarPlanos();
                },
              }),
            ),
            planoSel,
          )
        : null,
      rotulo("Nome do plano", nome),
      rotulo("Serviços (um por linha)", servicos),
      rotulo(
        "Cobrança",
        campoSelect({
          valor: t.billing || "mensal",
          opcoes: COBRANCAS,
          aoMudar: (v) => {
            t.billing = v;
            if (v !== "projeto") t.installments = [];
            mudou();
            montarTermos();
          },
        }),
        projeto(t) ? "Na assinatura, o valor entra como receita avulsa (uma por parcela), sem mensalidade." : "Na assinatura, o valor vira a mensalidade da empresa.",
      ),
      projeto(t)
        ? [
            h(
              "div",
              { class: "two" },
              rotulo("Valor do projeto (R$)", campoNumero({ valor: t.monthly, nulo: true, aoMudar: (v) => (set("monthly")(v), desenharParcelas()) })),
              rotulo("Prazo (meses)", campoNumero({ valor: t.termMonths, casas: 0, aoMudar: set("termMonths") }), "Sem renovação. 0 = pelo cronograma do anexo."),
            ),
            rotulo("Início", campoData(h("input", { class: "input", type: "date", value: t.startDate || "", onchange: (e) => (set("startDate")(e.target.value || null), desenharParcelas()) }))),
            h("div", { class: "stack-sm" }, h("h3", { class: "small-title" }, "Parcelas"), parcelasEl),
          ]
        : [
            h(
              "div",
              { class: "two" },
              rotulo("Mensalidade (R$)", campoNumero({ valor: t.monthly, nulo: true, aoMudar: set("monthly") })),
              rotulo("Dia do vencimento", campoNumero({ valor: t.dueDay, casas: 0, aoMudar: set("dueDay") }), "De 1 a 28."),
            ),
            h(
              "div",
              { class: "two" },
              rotulo("Início", campoData(h("input", { class: "input", type: "date", value: t.startDate || "", onchange: (e) => set("startDate")(e.target.value || null) }))),
              rotulo("Prazo (meses)", campoNumero({ valor: t.termMonths, casas: 0, aoMudar: set("termMonths") }), "0 = indeterminado."),
            ),
          ],
      rotulo("Implantação (R$)", campoNumero({ valor: t.setupFee, nulo: true, aoMudar: (v) => set("setupFee")(v ?? 0) }), "Cobrança única, registrada como receita avulsa na assinatura. Zero = não há."),
      rotulo("Observações", h("textarea", { class: "input", rows: 3, maxlength: 4000, oninput: (e) => set("notes")(e.target.value) }, t.notes)),
    );
    carregarPlanos();
  }

  function montar() {
    const empresaSel = empresas?.length
      ? rotulo(
          "Empresa já cadastrada (opcional)",
          campoSelect({ valor: c.companyId ?? "", opcoes: [["", "Cliente novo"], ...empresas.map((e) => [e.id, e.tradeName || e.legalName])], aoMudar: escolherEmpresa }),
          "Preenche os dados e o endereço da ficha. Na assinatura, a empresa passa a ativa (com a mensalidade, se o contrato for mensal).",
        )
      : null;
    colocar(
      blocoCliente,
      empresaSel,
      ...camposCliente(c.client, mudou, { comEndereco: true }),
      h("h3", { class: "small-title" }, "Quem assina pelo cliente"),
      h(
        "div",
        { class: "two" },
        rotulo("Nome", campoTexto({ valor: c.signer.name, aoMudar: (v) => ((c.signer.name = v), mudou()), maxlength: 160 })),
        rotulo("E-mail", campoTexto({ valor: c.signer.email, aoMudar: (v) => ((c.signer.email = v), mudou()), type: "email", maxlength: 254 }), "Recebe o código para assinar."),
      ),
    );
    montarTermos();
    desenharPrevia();
  }

  // Cliente pessoa física usa o modelo de pessoa física (e vice-versa): troca sozinho e avisa.
  function ajustarModelo() {
    const atual = setup.templates.find((t) => t.id === c.templateId);
    if (!problemaDoModelo(c.client, atual, setup.templates)) return;
    const novo = modeloPadrao(setup.templates, { pf: c.client.kind === "pf", projeto: c.terms.billing === "projeto" });
    if (!novo || novo === c.templateId) return;
    c.templateId = novo;
    modeloSel.value = novo;
    toast(`Modelo trocado para "${setup.templates.find((t) => t.id === novo).name}", próprio para este cliente.`);
  }

  function desenharPrevia() {
    ajustarModelo();
    const modelo = setup.templates.find((t) => t.id === c.templateId);
    const faltam = pendenciasDoContrato(c, setup.settings.doc);
    const problema = problemaDoModelo(c.client, modelo, setup.templates);
    if (problema) faltam.push(problema);
    let corpo = "";
    try {
      corpo = modelo ? montarContrato(modelo.body, camposDoContrato({ numero: salvo?.number, client: c.client, signer: c.signer, terms: c.terms }, setup.settings.doc, hojeBrasil())) : "";
    } catch {
      corpo = "";
    }
    colocar(
      previa,
      faltam.length
        ? h("div", { class: "alert alert-warn" }, h("strong", {}, "Falta para enviar:"), h("ul", {}, faltam.map((f) => h("li", {}, f))))
        : h("div", { class: "alert alert-ok" }, "Tudo pronto para enviar depois de salvar."),
      corpo ? documentoContrato({ number: salvo?.number, body: corpo, rascunho: true }) : h("p", { class: "muted" }, "Escolha um modelo para ver a prévia."),
    );
  }

  async function salvar() {
    erro.limpar();
    try {
      const r = await api("/api/contracts", { action: "save", id: salvo?.id ?? null, revision: salvo?.revision ?? null, contract: c });
      marcar(false);
      registrarPendencias(null);
      toast("Contrato salvo.");
      location.hash = `#/m/contratos/${r.contract.id}`;
    } catch (e) {
      erro.mostrar(e.message);
    }
  }

  const modeloSel = campoSelect({
    valor: c.templateId ?? "",
    opcoes: [["", "—"], ...modelosAtivos.map((t) => [t.id, t.name])],
    aoMudar: (v) => {
      c.templateId = v || null;
      mudou();
    },
  });

  colocar(
    area,
    h("a", { class: "muted small back", href: salvo ? `#/m/contratos/${salvo.id}` : "#/m/contratos" }, salvo ? `‹ Contrato nº ${salvo.number}` : "‹ Contratos"),
    h(
      "div",
      { class: "section-head" },
      h("h2", {}, salvo ? `Contrato nº ${salvo.number} (rascunho)` : "Novo contrato"),
      salvo?.proposalId ? h("a", { class: "small", href: `#/m/propostas/${salvo.proposalId}` }, `Da proposta nº ${salvo.proposalNumber}`) : null,
    ),
    erro.el,
    etapas([
      { titulo: "Cliente e assinatura", el: h("section", { class: "card form-wide" }, h("div", { class: "card-body" }, h("h2", {}, "Cliente"), blocoCliente)) },
      {
        titulo: "Plano e condições",
        el: h(
          "div",
          { class: "stack form-wide" },
          h("section", { class: "card" }, h("div", { class: "card-body" }, h("h2", {}, "Condições"), blocoTermos)),
          h("section", { class: "card" }, h("div", { class: "card-body" }, h("h2", {}, "Modelo"), rotulo("Modelo do contrato", modeloSel, h("a", { href: "#/m/contratos/modelos" }, "Ver modelos")))),
        ),
      },
      { titulo: "Revisar", el: h("div", { class: "stack" }, h("h2", { class: "small-title" }, "Prévia do contrato"), previa), aoEntrar: () => desenharPrevia() },
    ]).el,
    barra,
  );
  montar();
}

// ------------------------------------------------------------------------- detalhe ---
async function detalhe({ area, user }, id) {
  let r;
  let trilha = null;
  let parcelas = null;
  const carregar = async () => {
    r = await api(`/api/contracts?id=${id}`);
    trilha = r.contract.status === "rascunho" ? null : await api(`/api/contracts?events=${id}`).catch(() => null);
    parcelas = r.contract.status === "assinado" && projeto(r.contract.terms) ? (await api(`/api/contracts?installments=${id}`).catch(() => null))?.items : null;
    desenhar();
  };
  // Parcelas do projeto: quando vencem e, depois da assinatura, se já foram lançadas na Rentabilidade.
  const blocoParcelas = h("div", { class: "stack-sm" });
  function desenharParcelas(c) {
    const lista = parcelas || parcelasDoProjeto(c.terms).map((x, i) => ({ ...x, index: i + 1 }));
    colocar(
      blocoParcelas,
      lista.map((x, i, l) =>
        h(
          "div",
          { class: "row" },
          h("span", {}, `${l.length === 1 ? "Única" : `${i + 1}ª`}: ${formatarMoeda(x.amount)}, ${vencimentoDaParcela(x, c.settings?.installmentDays)}`),
          parcelas
            ? x.releasedOn
              ? h("span", { class: "badge badge-brand" }, `Lançada em ${dataBr(x.releasedOn)}`)
              : [
                  h("span", { class: "badge badge-warn" }, `Aguardando a Etapa ${x.stage ?? "?"}`),
                  c.canEdit
                    ? h(
                        "button",
                        {
                          class: "btn btn-sm",
                          type: "button",
                          onclick: () =>
                            confirm(`Confirmar que a Etapa ${x.stage} foi entregue e aceita? A ${i + 1}ª parcela (${formatarMoeda(x.amount)}) entra como receita avulsa deste mês.`) &&
                            acao({ action: "stageDone", id: c.id, index: x.index }, "Parcela lançada na Rentabilidade. Envie a cobrança ao cliente."),
                        },
                        `Etapa ${x.stage ?? "?"} entregue e aceita`,
                      )
                    : null,
                ]
            : null,
        ),
      ),
    );
  }
  const acao = async (corpo, msg) => {
    try {
      await api("/api/contracts", corpo);
      if (msg) toast(msg);
      await carregar();
    } catch (e) {
      toast(e.message, "error");
    }
  };

  function desenhar() {
    const c = r.contract;
    const link = c.token ? linkCliente("contrato", c.token) : null;
    const botoes = [];
    if (c.canEdit) {
      if (c.status === "rascunho") {
        botoes.push(h("a", { class: "btn btn-sm", href: `#/m/contratos/${c.id}/editar` }, icon("edit"), "Editar"));
        botoes.push(
          h(
            "button",
            {
              class: "btn btn-primary btn-sm",
              type: "button",
              onclick: () => confirm("Enviar o contrato? O texto fica fixo e é criado o link para o cliente assinar.") && acao({ action: "send", id: c.id, revision: c.revision }, "Contrato enviado. Copie o link para o cliente."),
            },
            "Enviar para assinatura",
          ),
        );
      }
      if (c.status === "enviado") {
        botoes.push(h("button", { class: "btn btn-primary btn-sm", type: "button", onclick: () => copiar(link) }, icon("copy"), "Copiar link"));
        if (r.emailReady) botoes.push(h("button", { class: "btn btn-sm", type: "button", onclick: () => acao({ action: "email", id: c.id }, `Link enviado para ${c.signer.email}.`) }, "Enviar por e-mail"));
        botoes.push(h("a", { class: "btn btn-sm", href: link, target: "_blank", rel: "noopener" }, icon("external"), "Ver como o cliente"));
        botoes.push(
          h("button", { class: "btn btn-sm", type: "button", onclick: () => confirm("Voltar para rascunho? O link atual deixa de funcionar.") && acao({ action: "status", id: c.id, revision: c.revision, status: "rascunho" }) }, "Voltar para rascunho"),
        );
      }
      if (c.status !== "assinado" && c.status !== "cancelado")
        botoes.push(
          h(
            "button",
            { class: "btn btn-sm btn-danger", type: "button", onclick: () => confirm("Cancelar este contrato? O link deixa de funcionar.") && acao({ action: "status", id: c.id, revision: c.revision, status: "cancelado" }, "Contrato cancelado.") },
            "Cancelar",
          ),
        );
    }
    if (c.canEdit && c.status === "assinado" && r.emailReady)
      botoes.push(h("button", { class: "btn btn-sm", type: "button", onclick: () => acao({ action: "sendCopy", id: c.id }, `Cópia enviada para ${c.signer.email}.`) }, "Reenviar cópia ao cliente"));
    if (!c.valuesHidden) botoes.push(h("button", { class: "btn btn-sm", type: "button", onclick: () => imprimir(`Contrato ${c.number} - ${c.client?.tradeName || c.client?.legalName || ""}`) }, "Imprimir / PDF"));

    let corpo = c.body;
    if (!corpo && c.template && !c.valuesHidden) {
      try {
        corpo = montarContrato(c.template.body, camposDoContrato({ numero: c.number, client: c.client, signer: c.signer, terms: c.terms }, c.settings, hojeBrasil()));
      } catch {
        corpo = "";
      }
    }
    colocar(
      area,
      h("a", { class: "muted small back no-print", href: "#/m/contratos" }, "‹ Contratos"),
      h(
        "div",
        { class: "section-head no-print" },
        h(
          "div",
          {},
          h("h2", {}, `Contrato nº ${c.number} — ${c.client?.tradeName || c.client?.legalName}`),
          h("p", { class: "row" }, badgeSituacao(SITUACOES_CONTRATO, c.status), h("span", { class: "muted small" }, `Modelo: ${c.templateName || "—"}`)),
        ),
        h("div", { class: "row" }, botoes),
      ),
      link && c.status === "enviado" ? h("div", { class: "card no-print" }, h("div", { class: "card-body row" }, h("span", { class: "muted small" }, "Link para assinar:"), h("code", { class: "inbox-address grow" }, link))) : null,
      c.status === "assinado"
        ? h(
            "div",
            { class: "alert alert-ok no-print" },
            `Assinado em ${dataHoraBr(c.signedAt)} por ${c.signature?.name}. `,
            c.companyId ? h("a", { href: `#/m/empresas/${c.companyId}` }, c.createdCompany ? "Empresa criada como ativa" : "Empresa atualizada para ativa") : null,
            c.valuesHidden
              ? null
              : projeto(c.terms)
                ? [", e o valor do projeto (", formatarMoeda(c.terms?.monthly), ") registrado como receita avulsa na Rentabilidade."]
                : [" com a mensalidade de ", formatarMoeda(c.terms?.monthly), "."],
          )
        : null,
      h(
        "div",
        { class: "card no-print" },
        h(
          "div",
          { class: "card-body" },
          h(
            "dl",
            { class: "kv" },
            h("dt", {}, "Criado"),
            h("dd", {}, `${dataHoraBr(c.createdAt)} por ${c.createdBy || "—"}`),
            c.proposalId ? [h("dt", {}, "Proposta"), h("dd", {}, h("a", { href: `#/m/propostas/${c.proposalId}` }, `nº ${c.proposalNumber}`))] : null,
            c.company ? [h("dt", {}, "Empresa"), h("dd", {}, h("a", { href: `#/m/empresas/${c.companyId}` }, c.company))] : null,
            h("dt", {}, "Assina"),
            h("dd", {}, c.signer?.name ? `${c.signer.name} (${c.signer.email})` : "—"),
            projeto(c.terms)
              ? [
                  h("dt", {}, "Valor do projeto"),
                  h("dd", {}, c.terms?.monthly ? `${formatarMoeda(c.terms.monthly)} · início ${dataBr(c.terms.startDate)}${c.terms.termMonths ? ` · ${c.terms.termMonths} ${c.terms.termMonths === 1 ? "mês" : "meses"}` : ""}` : "—"),
                  c.terms?.monthly
                    ? [h("dt", {}, "Parcelas"), h("dd", {}, blocoParcelas)]
                    : null,
                ]
              : [
                  h("dt", {}, "Mensalidade"),
                  h("dd", {}, c.terms?.monthly ? `${formatarMoeda(c.terms.monthly)} · vence dia ${c.terms.dueDay} · início ${dataBr(c.terms.startDate)}` : "—"),
                ],
            c.sentAt ? [h("dt", {}, "Enviado"), h("dd", {}, dataHoraBr(c.sentAt))] : null,
            c.status === "enviado" ? [h("dt", {}, "Visto pelo cliente"), h("dd", {}, c.viewedAt ? dataHoraBr(c.viewedAt) : "Ainda não abriu o link.")] : null,
          ),
          c.status === "rascunho" && !c.settings?.legalName ? h("p", { class: "alert alert-warn" }, "Preencha os dados da contratada antes de enviar. ", h("a", { href: "#/m/contratos/contratada" }, "Abrir")) : null,
        ),
      ),
      // Conta Azul antes da ficha de handoff: a ficha pendente é longa e escondia o botão de lançar.
      c.status === "assinado" && !projeto(c.terms) && user.isAdmin ? blocoCa : null,
      c.status === "assinado" && !projeto(c.terms) && c.companyId ? blocoHandoff : null,
      c.status === "assinado" && !projeto(c.terms) && !c.valuesHidden ? blocoReajustes : null,
      c.status === "enviado" && trilha?.events?.length ? h("div", { class: "no-print" }, trilhaDoAceite(null, trilha.events)) : null,
      c.valuesHidden
        ? h("p", { class: "alert alert-info" }, "Os valores e o texto do contrato ficam visíveis só para quem edita Contratos.")
        : corpo
        ? documentoContrato({ number: c.number, body: corpo, hash: c.hash, signature: c.signature, evidenceHash: trilha?.evidenceHash, events: trilha?.events, rascunho: c.status === "rascunho" })
        : h("p", { class: "muted" }, "Sem modelo escolhido."),
    );
    if (c.status === "assinado" && !projeto(c.terms) && c.companyId) cartaoHandoff(c.companyId, carregar).then((el) => colocar(blocoHandoff, el));
    if (c.status === "assinado" && !projeto(c.terms) && !c.valuesHidden) desenharReajustes(c);
    if (projeto(c.terms) && !c.valuesHidden) desenharParcelas(c);
    if (c.status === "assinado" && !projeto(c.terms) && user.isAdmin) blocoContaAzul(c.id).then((el) => colocar(blocoCa, el));
  }

  // Ficha de handoff Comercial → Operações: preenchida aqui, depois da assinatura.
  const blocoHandoff = h("div", { class: "no-print" });
  const blocoCa = h("div", { class: "no-print" });
  // Histórico de reajustes do contrato (aditivos), com o aviso ao cliente.
  const blocoReajustes = h("section", { class: "card no-print" });
  async function desenharReajustes(c) {
    let d;
    try {
      d = await api(`/api/contracts?adjustments=${c.id}`);
    } catch (e) {
      colocar(blocoReajustes, h("div", { class: "card-body" }, h("p", { class: "muted small" }, e.message)));
      return;
    }
    const aviso = async (a) => {
      try {
        await api("/api/contracts", { action: "adjustNotify", id: c.id, adjustment: a.id });
        toast(`Aditivo enviado para ${c.signer.email}.`);
        desenharReajustes(c);
      } catch (e) {
        toast(e.message, "error");
      }
    };
    colocar(
      blocoReajustes,
      h(
        "div",
        { class: "card-body stack-sm" },
        h("h2", {}, "Reajustes anuais"),
        h("p", { class: "muted small" }, d.next ? `Próxima data-base: ${dataBr(d.next)}. ` : "", h("a", { href: "#/m/contratos/reajustes" }, "Ver reajustes a fazer")),
        d.items.length
          ? h(
              "ul",
              { class: "stack-sm" },
              d.items.map((a) =>
                h(
                  "li",
                  {},
                  a.skipped
                    ? `${dataBr(a.dueOn)}: tratado fora do sistema (registrado por ${a.createdBy || "—"}).`
                    : [
                        h("strong", {}, `${dataBr(a.dueOn)}: IPCA ${formatarPercentual(a.indexPct)}`),
                        ` — de ${formatarMoeda(a.oldAmount)} para ${formatarMoeda(a.newAmount)} a partir de ${dataBr(a.startsOn).slice(3)}. `,
                        a.notifiedAt ? h("span", { class: "muted small" }, `Cliente avisado em ${dataHoraBr(a.notifiedAt)}. `) : null,
                        h("details", {}, h("summary", { class: "small" }, "Ver aditivo"), documentoContrato({ number: c.number, body: a.body, hash: a.hash, titulo: `Aditivo ao contrato nº ${c.number}` })),
                        c.canEdit && !a.notifiedAt && r.emailReady ? h("button", { class: "btn btn-sm", type: "button", onclick: () => aviso(a) }, "Enviar ao cliente por e-mail") : null,
                      ],
                ),
              ),
            )
          : h("p", { class: "muted small" }, "Nenhum reajuste registrado ainda."),
      ),
    );
  }
  await carregar();
}

// ----------------------------------------------------------------------- reajustes ---
async function reajustes({ area }) {
  let dias = 30;
  const corpo = h("div", { class: "stack" });
  colocar(area, corpo);
  async function carregar() {
    let d, setup;
    try {
      [d, setup] = await Promise.all([api(`/api/contracts?due=${dias}`), api("/api/contracts?setup=1")]);
    } catch (e) {
      colocar(corpo, h("p", { class: "alert alert-error" }, e.message));
      return;
    }
    const modelos = setup.templates.filter((t) => t.active);
    const padrao = modelos.find((t) => /reajuste/i.test(t.name))?.id || "";
    colocar(
      corpo,
      h(
        "section",
        { class: "card" },
        h(
          "div",
          { class: "card-body stack-sm" },
          h("h2", {}, "Reajustes anuais a fazer"),
          h(
            "p",
            { class: "muted small" },
            `Contratos mensais com data-base (aniversário do início) até ${dataBr(d.today && somarDiasIso(d.today, 30))}, e os atrasados. `,
            "Informe a variação do IPCA acumulada nos 12 meses anteriores (o sistema não busca o índice). Variação negativa não reduz o valor. ",
            "O novo valor vale na mensalidade da empresa a partir do mês da data-base.",
          ),
          d.adjustments.length ? h("div", { class: "stack" }, d.adjustments.map((x) => itemReajuste(x, modelos, padrao, d)) ) : h("p", { class: "muted" }, "Nenhum reajuste nos próximos 30 dias."),
        ),
      ),
      h(
        "section",
        { class: "card" },
        h(
          "div",
          { class: "card-body stack-sm" },
          h("h2", {}, "Projetos perto do fim do prazo"),
          d.projects.length
            ? h(
                "ul",
                { class: "stack-sm" },
                d.projects.map((p) =>
                  h(
                    "li",
                    {},
                    h("a", { href: `#/m/contratos/${p.contractId}` }, h("strong", {}, `Contrato nº ${p.number} — ${p.tradeName || p.client || p.company || "—"}`)),
                    ` · ${p.planName || "projeto"} · termina em ${dataBr(p.endsOn)} (${p.daysLeft === 0 ? "hoje" : `em ${p.daysLeft} dia${p.daysLeft > 1 ? "s" : ""}`})`,
                  ),
                ),
              )
            : h("p", { class: "muted" }, "Nenhum projeto termina nos próximos 30 dias."),
        ),
      ),
      h(
        "section",
        { class: "card" },
        h(
          "div",
          { class: "card-body stack-sm" },
          h("h2", {}, "Parcelas aguardando etapa"),
          h("p", { class: "muted small" }, "Parcelas de projeto que vencem depois da aceitação de uma etapa. Quando a etapa for aceita, marque no contrato para lançar a parcela e envie a cobrança."),
          (d.stages || []).length
            ? h(
                "ul",
                { class: "stack-sm" },
                d.stages.map((x) =>
                  h(
                    "li",
                    {},
                    h("a", { href: `#/m/contratos/${x.contractId}` }, h("strong", {}, `Contrato nº ${x.number} — ${x.tradeName || x.client || x.company || "—"}`)),
                    ` · ${x.index}ª de ${x.total} parcelas · ${formatarMoeda(x.amount)} · após a Etapa ${x.stage ?? "?"}`,
                  ),
                ),
              )
            : h("p", { class: "muted" }, "Nenhuma parcela aguardando etapa."),
        ),
      ),
    );
  }

  function itemReajuste(x, modelos, padrao, d) {
    const resultado = h("p", { class: "small" });
    const erro = erroBox();
    let pct = null;
    let modelo = padrao;
    const avisar = h("input", { type: "checkbox", checked: !!d.emailReady && !!x.signer?.email, disabled: !d.emailReady || !x.signer?.email });
    const atual = Number(x.currentAmount);
    const mostrar = () => {
      resultado.textContent =
        pct === null || pct === undefined ? `Mensalidade atual: ${formatarMoeda(atual)}.` : `Mensalidade: de ${formatarMoeda(atual)} para ${formatarMoeda(valorReajustado(atual, pct))}${pct <= 0 ? " (variação negativa ou zero: o valor não muda)" : ""}.`;
    };
    mostrar();
    async function aplicar() {
      erro.limpar();
      if (pct === null || pct === undefined) return erro.mostrar("Informe a variação do IPCA em %.");
      if (!modelo) return erro.mostrar("Escolha o modelo do aditivo.");
      if (!confirm(`Registrar o reajuste do contrato nº ${x.number}? A mensalidade da empresa passa a ${formatarMoeda(valorReajustado(atual, pct))} a partir de ${dataBr(x.dueOn).slice(3)}.`)) return;
      try {
        const r = await api("/api/contracts", { action: "adjust", id: x.contractId, due: x.dueOn, pct, templateId: modelo, notify: avisar.checked });
        if (r.emailError) toast(`Reajuste registrado, mas o e-mail não foi enviado: ${r.emailError}`, "error");
        else toast(avisar.checked ? `Reajuste registrado e aditivo enviado para ${x.signer.email}.` : "Reajuste registrado.");
        carregar();
      } catch (e) {
        erro.mostrar(e.message);
      }
    }
    async function pular() {
      if (!confirm(`Marcar o reajuste de ${dataBr(x.dueOn)} do contrato nº ${x.number} como tratado fora do sistema? A mensalidade não muda.`)) return;
      try {
        await api("/api/contracts", { action: "adjustSkip", id: x.contractId, due: x.dueOn });
        toast("Reajuste marcado como tratado.");
        carregar();
      } catch (e) {
        erro.mostrar(e.message);
      }
    }
    return h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-body stack-sm" },
        h(
          "div",
          { class: "row between" },
          h("a", { href: `#/m/contratos/${x.contractId}` }, h("strong", {}, `Contrato nº ${x.number} — ${x.tradeName || x.client || x.company || "—"}`)),
          h("span", { class: `badge${x.overdue ? " badge-warn" : ""}` }, `${x.overdue ? "Atrasado · " : ""}data-base ${dataBr(x.dueOn)}`),
        ),
        x.last && !x.last.skipped ? h("p", { class: "muted small" }, `Último reajuste: ${dataBr(x.last.dueOn)}, IPCA ${formatarPercentual(x.last.indexPct)}.`) : null,
        resultado,
        erro.el,
        d.canEdit
          ? [
              h(
                "div",
                { class: "two" },
                rotulo("Variação do IPCA em 12 meses (%)", campoNumero({ valor: null, nulo: true, aoMudar: (v) => ((pct = v), mostrar()) }), "Ex.: 4,56"),
                rotulo("Modelo do aditivo", campoSelect({ valor: modelo, opcoes: [["", "—"], ...modelos.map((t) => [t.id, t.name])], aoMudar: (v) => (modelo = v) })),
              ),
              h("label", { class: "row small" }, avisar, h("span", {}, d.emailReady ? `Enviar o aditivo por e-mail para ${x.signer?.email || "(sem e-mail)"}` : "Envio de e-mail indisponível (n8n não configurado)")),
              h(
                "div",
                { class: "row" },
                h("button", { class: "btn btn-primary btn-sm", type: "button", onclick: aplicar }, "Gerar aditivo e registrar"),
                h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: pular }, "Tratado fora do sistema"),
              ),
            ]
          : null,
      ),
    );
  }
  await carregar();
}

function somarDiasIso(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ------------------------------------------------------------------------- modelos ---
async function modelos({ area }) {
  const setup = await api("/api/contracts?setup=1");
  setup.canEdit = !!setup.canConfigure; // modelos e dados da contratada: só o administrador altera
  const lista = h("div", { class: "models-bar" });
  const editorArea = h("div", { class: "stack" });

  function desenharLista(selecionado) {
    colocar(
      lista,
      setup.canEdit ? h("button", { class: "btn btn-primary btn-sm", type: "button", onclick: () => abrir(null) }, icon("plus"), "Novo modelo") : null,
      setup.templates.length
        ? h(
            "div",
            { class: "card" },
            h(
              "ul",
              { class: "list" },
              setup.templates.map((t) =>
                h(
                  "li",
                  {},
                  h(
                    "button",
                    { class: `list-btn${t.id === selecionado ? " active" : ""}`, type: "button", onclick: () => abrir(t) },
                    h("strong", {}, t.name),
                    h("span", { class: "hint" }, `${t.active ? "Ativo" : "Inativo"} · usado em ${t.used} ${t.used === 1 ? "contrato" : "contratos"}`),
                  ),
                ),
              ),
            ),
          )
        : h("p", { class: "muted" }, "Nenhum modelo."),
    );
  }

  function abrir(t) {
    desenharLista(t?.id);
    const m = { name: t?.name || "", body: t?.body || "# CONTRATO\n\n", active: t?.active ?? true };
    const erro = erroBox();
    const previa = h("div");
    const avisos = h("div");
    const { barra, marcar, sujo } = barraSalvar({ podeEditar: setup.canEdit, aoSalvar: salvar, aoDescartar: () => abrir(t), info: t ? infoAtualizacao(t.updatedBy, t.updatedAt) : "Modelo novo" });
    registrarPendencias(sujo);
    const texto = h("textarea", { class: "input mono", rows: 24, maxlength: 100000, disabled: !setup.canEdit, spellcheck: "true" }, m.body);
    let tempo;
    texto.addEventListener("input", () => {
      m.body = texto.value;
      marcar(true);
      clearTimeout(tempo);
      tempo = setTimeout(desenharPrevia, 300);
    });
    const exemplo = camposDoContrato(
      {
        numero: 123,
        client: { ...contratoVazio().client, kind: "pj", document: "11222333000181", legalName: "Cliente Exemplo Ltda", tradeName: "Cliente Exemplo", address: { cep: "01001000", street: "Praça da Sé", number: "100", complement: "", district: "Sé", city: "São Paulo", state: "SP" } },
        signer: { name: "Pessoa Exemplo", email: "pessoa@exemplo.com" },
        terms: { ...contratoVazio().terms, planName: "Plano Exemplo", services: ["Contas a pagar", "Conciliação bancária"], monthly: 1000, setupFee: 0, startDate: hojeBrasil() },
      },
      {
        ...contratadaVazia(),
        legalName: "(razão social da contratada)",
        city: "(cidade)",
        forum: "(foro)",
        representative: "(representante)",
        address: "(endereço)",
        ...Object.fromEntries(Object.entries(setup.settings.doc || {}).filter(([, v]) => v)),
      },
      hojeBrasil(),
    );
    function desenharPrevia() {
      const desconhecidos = camposDesconhecidos(m.body);
      colocar(avisos, desconhecidos.length ? h("div", { class: "alert alert-error" }, `Campos desconhecidos: ${desconhecidos.map((k) => `{{${k}}}`).join(", ")}`) : null);
      colocar(previa, documentoContrato({ number: 123, body: montarContrato(m.body, exemplo) }));
    }
    function inserir(chave) {
      const marcaTxt = `{{${chave}}}`;
      const ini = texto.selectionStart ?? texto.value.length;
      texto.setRangeText(marcaTxt, ini, texto.selectionEnd ?? ini, "end");
      texto.focus();
      texto.dispatchEvent(new Event("input"));
    }
    async function salvar() {
      erro.limpar();
      try {
        const r = await api("/api/contracts", { action: "template", id: t?.id ?? null, revision: t?.revision ?? null, ...m });
        marcar(false);
        registrarPendencias(null);
        toast("Modelo salvo.");
        const novo = { ...r.template, used: t?.used ?? 0 };
        setup.templates = [...setup.templates.filter((x) => x.id !== novo.id), novo].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, "pt-BR"));
        abrir(novo);
      } catch (e) {
        erro.mostrar(e.message);
      }
    }
    colocar(
      editorArea,
      erro.el,
      h(
        "section",
        { class: "card" },
        h(
          "div",
          { class: "card-body stack-sm" },
          h(
            "div",
            { class: "two" },
            rotulo("Nome do modelo", campoTexto({ valor: m.name, aoMudar: (v) => ((m.name = v), marcar(true)), maxlength: 120, disabled: !setup.canEdit })),
            h("label", { class: "switch" }, h("input", { type: "checkbox", checked: m.active, disabled: !setup.canEdit, onchange: (e) => ((m.active = e.target.checked), marcar(true)) }), "Ativo (aparece ao criar contratos)"),
          ),
          h("p", { class: "hint" }, "Linhas que começam com “# ” viram títulos; com “- ”, itens de lista; uma linha em branco separa parágrafos. Os campos entre chaves são trocados pelos dados do contrato."),
        ),
      ),
      // Texto e prévia lado a lado: a prévia acompanha a rolagem.
      h(
        "div",
        { class: "model-split" },
        h(
          "section",
          { class: "card" },
          h(
            "div",
            { class: "card-body stack-sm" },
            rotulo("Texto", texto),
            avisos,
            setup.canEdit
              ? h(
                  "details",
                  {},
                  h("summary", {}, "Inserir campo"),
                  h(
                    "div",
                    { class: "chips" },
                    CAMPOS.map(([k, d]) => h("button", { class: "btn btn-sm btn-ghost", type: "button", title: d, onclick: () => inserir(k) }, `{{${k}}}`)),
                  ),
                )
              : null,
          ),
        ),
        h("div", { class: "model-preview" }, h("h2", { class: "small-title" }, "Prévia com dados de exemplo"), previa),
      ),
      barra,
    );
    desenharPrevia();
  }

  colocar(
    area,
    h("p", { class: "muted small" }, "O modelo que acompanha o sistema é um ponto de partida: revise o texto com o advogado antes de usar."),
    lista,
    editorArea,
  );
  if (setup.templates.length) abrir(setup.templates[0]);
  else desenharLista(null);
}

// --------------------------------------------------------------------- contratada ---
async function contratada({ area }) {
  const setup = await api("/api/contracts?setup=1");
  setup.canEdit = !!setup.canConfigure; // modelos e dados da contratada: só o administrador altera
  let s = setup.settings;
  let d = { ...contratadaVazia(), ...s.doc };
  const erro = erroBox();
  const pend = h("div");
  const { barra, marcar, sujo } = barraSalvar({ podeEditar: setup.canEdit, aoSalvar: salvar, aoDescartar: () => {
      colocar(area);
      contratada({ area });
    }, info: infoAtualizacao(s.updatedBy, s.updatedAt) });
  registrarPendencias(sujo);
  const set = (k) => (v) => {
    d[k] = v;
    marcar(true);
    mostrarPend();
  };
  const mostrarPend = () => {
    const f = pendenciasDaContratada(d);
    colocar(pend, f.length ? h("div", { class: "alert alert-warn" }, `Falta preencher: ${f.join(", ")}. Sem isso, os contratos não podem ser enviados.`) : null);
  };
  async function salvar() {
    erro.limpar();
    try {
      const r = await api("/api/contracts", { action: "settings", revision: s.revision, doc: d });
      s = r.settings;
      d = { ...contratadaVazia(), ...s.doc };
      marcar(false);
      registrarPendencias(null);
      toast("Dados da contratada salvos.");
    } catch (e) {
      erro.mostrar(e.message);
    }
  }
  const campo = (k, t, max, extra = {}) => rotulo(t, campoTexto({ valor: d[k], aoMudar: set(k), maxlength: max, disabled: !setup.canEdit, ...extra }));
  colocar(
    area,
    erro.el,
    pend,
    h(
      "section",
      { class: "card" },
      h(
        "div",
        { class: "card-body stack-sm" },
        h("p", { class: "muted small" }, "Dados da Fintria que entram em todos os contratos."),
        h("div", { class: "two" }, campo("legalName", "Razão social", 200), campo("document", "CNPJ", 20, { inputmode: "numeric" })),
        campo("address", "Endereço completo", 300),
        h("div", { class: "two" }, campo("representative", "Representante (nome e cargo)", 200), campo("email", "E-mail de contato", 254, { type: "email" })),
        h("div", { class: "two" }, campo("city", "Cidade (para a data do contrato)", 100), campo("forum", "Foro (comarca)", 100)),
        rotulo(
          "Prazo para pagar as parcelas de projeto (dias corridos)",
          campoNumero({ valor: d.installmentDays ?? 15, casas: 0, desabilitado: !setup.canEdit, aoMudar: set("installmentDays") }),
          "Conta da assinatura ou da aceitação da etapa. Vale para os próximos contratos; os já enviados não mudam.",
        ),
      ),
    ),
    barra,
  );
  mostrarPend();
}
