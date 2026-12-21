// Módulo CRM.
// #/m/crm               funil (colunas por etapa, arrastar para mudar de etapa)
// #/m/crm/indicadores   conversão por etapa e por origem, tempo até fechar, valor em negociação
// #/m/crm/novo          lead novo
// #/m/crm/<id>          lead: dados, etapa, próximos passos, histórico e propostas
import { api } from "../../api.js";
import { anexar, colocar, h, icon, openDialog, toast } from "../../dom.js";
import { ETAPAS_CRM, ORIGENS_LEAD, TIPOS_ATIVIDADE, indicadoresCrm, nomeDe, ordemEtapa } from "../../shared/crm.js";
import { formatarMoeda, formatarNumero } from "../../shared/precificacao.js";
import { hojeBrasil, somarDias } from "../../shared/tarefas.js";
import { campoNumero, campoSelect, rotulo } from "../campos.js";
import { erroBox, indicador } from "../comum.js";
import { dataBr, dataHoraBr } from "../documentos.js";
import { badgeSituacao } from "../vendas.js";
import { SITUACOES_PROPOSTA } from "../../shared/propostas.js";

const COR_ETAPA = { ganho: "badge-ok", perdido: "badge-off", proposta: "badge-warn", negociacao: "badge-warn", novo: "badge-brand" };
const badgeEtapa = (k) => h("span", { class: `badge ${COR_ETAPA[k] || ""}` }, nomeDe(ETAPAS_CRM, k));
const quando = (local) => (local ? `${dataBr(local)} ${local.slice(11, 16)}` : "sem data");

export async function renderCrm(ctx) {
  const [id] = ctx.rota || [];
  const area = h("div", { class: "stack" });
  const aba = id === "indicadores" ? "#/m/crm/indicadores" : "#/m/crm";
  anexar(
    ctx.page,
    h("nav", { class: "tabs no-print", "aria-label": "Seções" }, [["#/m/crm", "Funil"], ["#/m/crm/indicadores", "Indicadores"]].map(([href, t]) => h("a", { href, "aria-current": href === aba ? "page" : null }, t))),
    area,
  );
  const c = { ...ctx, area };
  if (id === "indicadores") return indicadores(c);
  if (id === "novo") return ficha(c, null);
  if (id) return ficha(c, id);
  return funil(c);
}

// Pede o motivo da perda. Devolve o texto ou null (cancelou).
function motivoDaPerda(nome) {
  return openDialog((close) => {
    const campo = h("textarea", { class: "input", rows: 3, maxlength: 1000, required: true, placeholder: "Ex.: achou caro; fechou com outro escritório; sem retorno" });
    const form = h(
      "form",
      { class: "dialog", onsubmit: (e) => (e.preventDefault(), campo.value.trim() ? close(campo.value.trim()) : campo.reportValidity()) },
      h("div", { class: "dialog-head" }, h("h2", {}, `Perdido: ${nome}`)),
      h("div", { class: "dialog-body stack-sm" }, rotulo("Motivo da perda (obrigatório)", campo)),
      h("div", { class: "dialog-foot" }, h("button", { class: "btn", type: "button", onclick: () => close(null) }, "Cancelar"), h("button", { class: "btn btn-primary", type: "submit" }, "Marcar como perdido")),
    );
    setTimeout(() => campo.focus());
    return form;
  });
}

async function mudarEtapa(lead, etapa) {
  let reason = "";
  if (etapa === "perdido") {
    reason = await motivoDaPerda(lead.name);
    if (!reason) return null;
  }
  try {
    return (await api("/api/crm", { action: "stage", id: lead.id, revision: lead.revision, stage: etapa, reason })).lead;
  } catch (e) {
    toast(e.message, "error");
    return null;
  }
}

// ---------------------------------------------------------------------------- funil ---
async function funil({ area, user }) {
  let dados;
  let busca = "";
  let dono = "";
  const quadro = h("div", { class: "crm-board" });
  const campoBusca = h("input", { class: "input", type: "search", placeholder: "Buscar empresa, contato ou e-mail", "aria-label": "Buscar", oninput: (e) => ((busca = e.target.value.trim().toLowerCase()), desenhar()) });

  async function carregar() {
    try {
      dados = await api("/api/crm");
    } catch (e) {
      colocar(area, h("div", { class: "alert alert-error" }, e.message));
      return;
    }
    const filtroDono = campoSelect({ valor: dono, opcoes: [["", "Todos os responsáveis"], [user.id, "Só os meus"], ["-", "Sem responsável"], ...dados.users.filter((u) => u.id !== user.id).map((u) => [u.id, u.name])], aoMudar: (v) => ((dono = v), desenhar()), "aria-label": "Responsável" });
    colocar(
      area,
      h(
        "div",
        { class: "toolbar" },
        h("div", { class: "grow" }, campoBusca),
        filtroDono,
        dados.canEdit ? h("a", { class: "btn btn-primary", href: "#/m/crm/novo" }, icon("plus"), "Novo lead") : null,
      ),
      dados.canEdit ? h("p", { class: "muted small" }, "Arraste o cartão para mudar de etapa (ou abra o lead). Perdido pede o motivo.") : null,
      quadro,
    );
    desenhar();
  }

  function visivel(l) {
    if (dono === "-" ? l.ownerId : dono && l.ownerId !== dono) return false;
    return !busca || [l.name, l.contactName, l.email, l.segment].some((x) => String(x || "").toLowerCase().includes(busca));
  }

  function cartao(l) {
    const p = l.proposal;
    return h(
      "a",
      {
        class: "crm-card",
        href: `#/m/crm/${l.id}`,
        draggable: dados.canEdit ? "true" : "false",
        ondragstart: (e) => {
          e.dataTransfer.setData("text/plain", l.id);
          e.dataTransfer.effectAllowed = "move";
        },
      },
      h("strong", {}, l.name),
      l.contactName ? h("span", { class: "small muted" }, l.contactName) : null,
      h("span", { class: "row small" }, l.value ? h("span", {}, formatarMoeda(l.value)) : null, l.owner ? h("span", { class: "muted" }, l.owner) : h("span", { class: "muted" }, "sem responsável")),
      l.next ? h("span", { class: `small${l.next.late ? " text-danger" : ""}` }, icon("calendar"), ` ${nomeDe(TIPOS_ATIVIDADE, l.next.kind)} · ${quando(l.next.due)}`) : !["ganho", "perdido"].includes(l.stage) ? h("span", { class: "small text-warn" }, "Sem próximo passo") : null,
      p ? h("span", { class: "small" }, badgeSituacao(SITUACOES_PROPOSTA, p.status, p.status === "enviada" ? (p.viewCount ? "vista" : "não aberta") : null), ` nº ${p.number}`) : null,
    );
  }

  function desenhar() {
    const leads = dados.leads.filter(visivel);
    colocar(
      quadro,
      ETAPAS_CRM.map(([k, nome]) => {
        const da = leads.filter((l) => l.stage === k);
        const total = da.reduce((s, l) => s + (Number(l.value) || 0), 0);
        const col = h(
          "section",
          {
            class: `crm-col crm-${k}`,
            "aria-label": nome,
            ondragover: (e) => dados.canEdit && (e.preventDefault(), col.classList.add("alvo")),
            ondragleave: () => col.classList.remove("alvo"),
            ondrop: async (e) => {
              e.preventDefault();
              col.classList.remove("alvo");
              const l = dados.leads.find((x) => x.id === e.dataTransfer.getData("text/plain"));
              if (!l || l.stage === k) return;
              const novo = await mudarEtapa(l, k);
              if (novo) Object.assign(l, novo), desenhar();
            },
          },
          h("header", {}, h("strong", {}, nome), h("span", { class: "muted small" }, `${da.length}${total ? ` · ${formatarMoeda(total)}` : ""}`)),
          // Ganhos e perdidos: só os 20 mais recentes (o resto continua nos indicadores).
          (["ganho", "perdido"].includes(k) ? da.slice(0, 20) : da).map(cartao),
          ["ganho", "perdido"].includes(k) && da.length > 20 ? h("p", { class: "muted small" }, `e mais ${da.length - 20}`) : null,
        );
        return col;
      }),
    );
  }
  await carregar();
}

// ---------------------------------------------------------------------------- ficha ---
async function ficha({ area, user }, id) {
  let l = null;
  let setup;
  try {
    setup = await api("/api/crm");
    if (id) l = (await api(`/api/crm?id=${encodeURIComponent(id)}`)).lead;
  } catch (e) {
    colocar(area, h("div", { class: "alert alert-error" }, e.message));
    return;
  }
  const pode = setup.canEdit;
  const pessoas = setup.users.map((u) => [u.id, u.name]);

  const acao = async (corpo, msg) => {
    try {
      const r = await api("/api/crm", corpo);
      if (msg) toast(msg);
      l = r.lead.activities ? r.lead : (await api(`/api/crm?id=${l.id}`)).lead;
      desenhar();
      return true;
    } catch (e) {
      toast(e.message, "error");
      return false;
    }
  };

  function dadosDoLead() {
    const erro = erroBox();
    const d = l
      ? { name: l.name, contactName: l.contactName, email: l.email, phone: l.phone, document: l.document, source: l.source, segment: l.segment, revenue: l.revenue, value: l.value, ownerId: l.ownerId, notes: l.notes }
      : { name: "", contactName: "", email: "", phone: "", document: "", source: "indicacao", segment: "", revenue: null, value: null, ownerId: user.id, notes: "" };
    const texto = (k, attrs = {}) => h("input", { class: "input", value: d[k] ?? "", disabled: !pode, oninput: (e) => (d[k] = e.target.value), ...attrs });
    const salvar = async (e) => {
      e.preventDefault();
      erro.limpar();
      try {
        const r = await api("/api/crm", { action: "save", id: l?.id ?? null, revision: l?.revision ?? null, lead: d });
        toast(l ? "Lead salvo." : "Lead criado.");
        if (!l) location.hash = `#/m/crm/${r.lead.id}`;
        else (l = r.lead), desenhar();
      } catch (x) {
        erro.mostrar(x.message);
      }
    };
    return h(
      "form",
      { class: "card", onsubmit: salvar },
      h(
        "div",
        { class: "card-body" },
        h("h2", {}, "Dados"),
        erro.el,
        h(
          "div",
          { class: "form-grid" },
          rotulo("Empresa ou nome do cliente", texto("name", { required: true, maxlength: 200 })),
          rotulo("Contato", texto("contactName", { maxlength: 160 })),
          rotulo("E-mail", texto("email", { type: "email", maxlength: 254 })),
          rotulo("Telefone (com DDD)", texto("phone", { inputmode: "tel", maxlength: 20 })),
          rotulo("CNPJ ou CPF (opcional)", texto("document", { inputmode: "numeric", maxlength: 18 })),
          rotulo("Origem", campoSelect({ valor: d.source, opcoes: ORIGENS_LEAD, desabilitado: !pode, aoMudar: (v) => (d.source = v) })),
          rotulo("Nicho", texto("segment", { maxlength: 120, placeholder: "Ex.: restaurante, clínica" })),
          rotulo("Faturamento mensal estimado (R$)", campoNumero({ valor: d.revenue, nulo: true, desabilitado: !pode, aoMudar: (v) => (d.revenue = v) }), "Vai para o diagnóstico da proposta."),
          rotulo("Valor estimado do negócio (R$)", campoNumero({ valor: d.value, nulo: true, desabilitado: !pode, aoMudar: (v) => (d.value = v) }), "Mensalidade ou valor do projeto. A proposta enviada atualiza."),
          rotulo("Responsável", campoSelect({ valor: d.ownerId ?? "", opcoes: [["", "Sem responsável"], ...pessoas], desabilitado: !pode, aoMudar: (v) => (d.ownerId = v || null) })),
        ),
        rotulo("Observações", h("textarea", { class: "input", rows: 3, maxlength: 4000, disabled: !pode, oninput: (e) => (d.notes = e.target.value) }, d.notes)),
        pode ? h("div", { class: "row" }, h("button", { class: "btn btn-primary", type: "submit" }, l ? "Salvar dados" : "Criar lead")) : null,
      ),
    );
  }

  function etapas() {
    return h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-body stack-sm" },
        h("div", { class: "row between" }, h("h2", {}, "Etapa"), h("span", { class: "muted small" }, `Desde ${dataHoraBr(l.stageAt)}`)),
        h(
          "div",
          { class: "crm-steps", role: "group", "aria-label": "Mudar de etapa" },
          ETAPAS_CRM.map(([k, nome]) =>
            h(
              "button",
              {
                type: "button",
                class: `btn btn-sm${l.stage === k ? " btn-primary" : ""}`,
                "aria-pressed": String(l.stage === k),
                disabled: !pode || l.stage === k,
                onclick: async () => {
                  const novo = await mudarEtapa(l, k);
                  if (novo) (l = (await api(`/api/crm?id=${l.id}`)).lead), desenhar();
                },
              },
              ordemEtapa(k) >= 0 && ordemEtapa(k) < ordemEtapa(l.stage) ? "✓ " : "",
              nome,
            ),
          ),
        ),
        l.stage === "perdido" ? h("p", { class: "small" }, h("strong", {}, "Motivo da perda: "), l.lostReason) : null,
      ),
    );
  }

  function proximosPassos() {
    const a = { kind: "ligacao", description: "", due: "", ownerId: l.ownerId || user.id };
    const data = h("input", { class: "input", type: "datetime-local", min: `${hojeBrasil()}T00:00`, onchange: (e) => (a.due = e.target.value) });
    const form = pode
      ? h(
          "form",
          {
            class: "crm-activity-form",
            onsubmit: async (e) => {
              e.preventDefault();
              await acao({ action: "activity", leadId: l.id, activity: a }, a.due ? "Atividade criada e colocada na Agenda." : "Atividade criada.");
            },
          },
          rotulo("Tipo", campoSelect({ valor: a.kind, opcoes: TIPOS_ATIVIDADE, aoMudar: (v) => (a.kind = v) })),
          rotulo("Data e hora", data, "Com data, entra na Agenda do responsável."),
          rotulo("Responsável", campoSelect({ valor: a.ownerId, opcoes: pessoas, aoMudar: (v) => (a.ownerId = v) })),
          rotulo("O que fazer", h("input", { class: "input", maxlength: 2000, placeholder: "Ex.: ligar para apresentar a proposta", oninput: (e) => (a.description = e.target.value) })),
          h("button", { class: "btn btn-primary", type: "submit" }, icon("plus"), "Adicionar"),
        )
      : null;
    return h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-body stack-sm" },
        h("h2", {}, "Próximos passos"),
        l.activities.length
          ? h(
              "ul",
              { class: "block-list" },
              l.activities.map((x) =>
                h(
                  "li",
                  { class: x.doneAt ? "muted" : "" },
                  h("input", { type: "checkbox", checked: !!x.doneAt, disabled: !pode, "aria-label": "Feita", onchange: (e) => acao({ action: "activityDone", id: x.id, done: e.target.checked }) }),
                  h(
                    "div",
                    { class: "grow" },
                    h("strong", {}, nomeDe(TIPOS_ATIVIDADE, x.kind)),
                    ` · ${quando(x.due)}`,
                    x.owner ? ` · ${x.owner}` : "",
                    x.late ? h("span", { class: "badge badge-danger" }, "atrasada") : null,
                    x.description ? h("div", { class: "hint" }, x.description) : null,
                  ),
                  pode ? h("button", { class: "btn btn-ghost btn-sm", type: "button", "aria-label": "Apagar atividade", onclick: () => confirm("Apagar esta atividade? Ela sai também da Agenda.") && acao({ action: "activityDelete", id: x.id }) }, icon("trash")) : null,
                ),
              ),
            )
          : h("p", { class: "muted small" }, "Nenhum próximo passo. Todo lead aberto deve ter um."),
        form,
      ),
    );
  }

  function historico() {
    let nota = "";
    const campo = h("textarea", { class: "input", rows: 2, maxlength: 4000, placeholder: "Anotação (como foi a conversa, o que o cliente pediu…)", oninput: (e) => (nota = e.target.value) });
    const linha = (x) => {
      const t =
        x.kind === "criado"
          ? "Lead criado."
          : x.kind === "etapa"
            ? `${x.from ? `${nomeDe(ETAPAS_CRM, x.from)} → ` : ""}${nomeDe(ETAPAS_CRM, x.to)}${x.text ? `: ${x.text}` : ""}`
            : x.text;
      return h("li", {}, h("span", { class: "grow" }, h("span", { class: "small muted" }, `${dataHoraBr(x.at)} · ${x.user || "automático"}`), h("span", { class: "crm-note" }, t)));
    };
    return h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-body stack-sm" },
        h("h2", {}, "Histórico"),
        pode
          ? h(
              "div",
              { class: "stack-sm" },
              campo,
              h("div", { class: "row" }, h("button", { class: "btn btn-sm", type: "button", onclick: async () => nota.trim() && (await acao({ action: "note", id: l.id, text: nota }, "Anotação registrada.")) }, "Registrar anotação")),
            )
          : null,
        h("ul", { class: "block-list crm-timeline" }, l.history.map(linha)),
      ),
    );
  }

  function propostas() {
    return h(
      "div",
      { class: "card" },
      h(
        "div",
        { class: "card-body stack-sm" },
        h("div", { class: "row between" }, h("h2", {}, "Propostas"), setup.canPropose ? h("a", { class: "btn btn-sm btn-primary", href: `#/m/propostas/nova/lead/${l.id}` }, icon("file"), "Criar proposta") : null),
        l.proposals.length
          ? h(
              "ul",
              { class: "block-list" },
              l.proposals.map((p) =>
                h(
                  "li",
                  {},
                  h("a", { href: `#/m/propostas/${p.id}` }, `Proposta nº ${p.number}`),
                  badgeSituacao(SITUACOES_PROPOSTA, p.status, p.status === "enviada" ? (p.viewCount ? `vista ${p.viewCount}x` : "não aberta") : null),
                  p.contracts.map((c) => [h("a", { href: `#/m/contratos/${c.id}` }, `contrato nº ${c.number} (${c.status})`), c.companyId ? h("a", { href: `#/m/empresas/${c.companyId}` }, c.company) : null]),
                ),
              ),
            )
          : h("p", { class: "muted small" }, "Nenhuma proposta. Enviada, o lead vai para \"Proposta enviada\"; aceita, fecha como ganho. O contrato assinado cria a empresa."),
      ),
    );
  }

  function desenhar() {
    colocar(
      area,
      h("a", { class: "muted small back", href: "#/m/crm" }, "‹ Funil"),
      l
        ? h(
            "div",
            { class: "section-head" },
            h("div", {}, h("h2", {}, `${l.name} (lead nº ${l.number})`), h("p", { class: "row" }, badgeEtapa(l.stage), h("span", { class: "muted small" }, `${nomeDe(ORIGENS_LEAD, l.source)} · criado em ${dataBr(l.createdAt)}`))),
            pode
              ? h("button", { class: "btn btn-sm btn-danger", type: "button", onclick: async () => {
                  if (!confirm("Apagar este lead? Ele sai do funil e dos indicadores.")) return;
                  try {
                    await api("/api/crm", { action: "delete", id: l.id });
                    toast("Lead apagado.");
                    location.hash = "#/m/crm";
                  } catch (e) {
                    toast(e.message, "error");
                  }
                } }, icon("trash"), "Apagar")
              : null,
          )
        : h("div", { class: "section-head" }, h("h2", {}, "Novo lead")),
      l ? h("div", { class: "crm-detail" }, h("div", { class: "stack" }, etapas(), proximosPassos(), historico()), h("div", { class: "stack" }, dadosDoLead(), propostas())) : dadosDoLead(),
    );
  }
  desenhar();
}

// ---------------------------------------------------------------------- indicadores ---
async function indicadores({ area }) {
  let dados;
  try {
    dados = await api("/api/crm");
  } catch (e) {
    colocar(area, h("div", { class: "alert alert-error" }, e.message));
    return;
  }
  const hoje = hojeBrasil();
  let de = somarDias(hoje, -89);
  let ate = hoje;
  const corpo = h("div", { class: "stack" });
  const data = (v, f) => h("input", { class: "input", type: "date", value: v, onchange: (e) => e.target.value && (f(e.target.value), desenhar()) });
  const pct = (v) => `${formatarNumero(v, 0)}%`;
  const barra = (v) => h("span", { class: "crm-bar", "aria-hidden": "true" }, h("span", { style: `width:${Math.min(100, v)}%` }));

  function desenhar() {
    const r = indicadoresCrm(dados.leads, de, ate);
    colocar(
      corpo,
      h(
        "div",
        { class: "kpi-row" },
        indicador("Leads no período", String(r.total)),
        indicador("Ganhos", String(r.ganhos), `${r.perdidos} ${r.perdidos === 1 ? "perdido" : "perdidos"}`),
        indicador("Conversão", pct(r.conversaoPct), "ganhos ÷ leads do período", true),
        indicador("Tempo médio até fechar", r.tempoMedioDias === null ? "—" : `${formatarNumero(r.tempoMedioDias, 0)} dias`, "dos ganhos"),
        indicador("Em negociação agora", dados.canEdit ? formatarMoeda(r.valorEmNegociacao) : String(r.emNegociacao), `${r.emNegociacao} ${r.emNegociacao === 1 ? "lead" : "leads"} com proposta ou em negociação`),
      ),
      h(
        "div",
        { class: "two crm-two" },
        h(
          "section",
          { class: "card" },
          h(
            "div",
            { class: "card-body" },
            h("h2", {}, "Conversão por etapa"),
            h("p", { class: "hint" }, "Dos leads criados no período, quantos chegaram a cada etapa."),
            h(
              "table",
              { class: "mini-table" },
              h("thead", {}, h("tr", {}, h("th", {}, "Etapa"), h("th", { class: "num-col" }, "Leads"), h("th", { class: "num-col" }, "%"), h("th", {}, ""))),
              h("tbody", {}, r.porEtapa.map((x) => h("tr", {}, h("td", {}, nomeDe(ETAPAS_CRM, x.etapa)), h("td", { class: "num-col" }, String(x.n)), h("td", { class: "num-col" }, pct(x.pct)), h("td", {}, barra(x.pct))))),
            ),
          ),
        ),
        h(
          "section",
          { class: "card" },
          h(
            "div",
            { class: "card-body" },
            h("h2", {}, "Conversão por origem"),
            r.porOrigem.length
              ? h(
                  "table",
                  { class: "mini-table" },
                  h("thead", {}, h("tr", {}, h("th", {}, "Origem"), h("th", { class: "num-col" }, "Leads"), h("th", { class: "num-col" }, "Ganhos"), h("th", { class: "num-col" }, "%"))),
                  h("tbody", {}, r.porOrigem.map((x) => h("tr", {}, h("td", {}, nomeDe(ORIGENS_LEAD, x.origem)), h("td", { class: "num-col" }, String(x.total)), h("td", { class: "num-col" }, String(x.ganhos)), h("td", { class: "num-col" }, pct(x.pct))))),
                )
              : h("p", { class: "muted small" }, "Nenhum lead no período."),
          ),
        ),
      ),
      h(
        "section",
        { class: "card" },
        h(
          "div",
          { class: "card-body" },
          h("h2", {}, "Propostas vistas e não respondidas"),
          r.vistasSemResposta.length
            ? h(
                "ul",
                { class: "block-list" },
                r.vistasSemResposta.map((l) =>
                  h("li", {}, h("a", { class: "grow", href: `#/m/crm/${l.id}` }, l.name), h("span", { class: "small muted" }, `proposta nº ${l.proposal.number} · aberta ${l.proposal.viewCount}x, a última vez em ${dataHoraBr(l.proposal.viewedAt)}`), l.owner ? h("span", { class: "small" }, l.owner) : null),
                ),
              )
            : h("p", { class: "muted small" }, "Nenhuma. Boa hora para ligar é logo depois que o cliente abre a proposta."),
        ),
      ),
    );
  }
  colocar(area, h("div", { class: "toolbar" }, rotulo("De", data(de, (v) => (de = v))), rotulo("Até", data(ate, (v) => (ate = v)))), corpo);
  desenhar();
}
