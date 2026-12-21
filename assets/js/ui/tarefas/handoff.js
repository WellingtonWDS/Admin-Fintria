// Ficha de handoff Comercial → Operações (Fase 19). Preenchida no contrato assinado (Contratos);
// a aba Implantação da empresa mostra a mesma ficha para consulta.
// Enviar a ficha: contatos entram na empresa, check-in D+7 na Agenda, aviso à equipe, e-mail de
// boas-vindas ao cliente (n8n) e, pelo fluxo 7, a pasta do cliente no Drive.
import { api } from "../../api.js";
import { colocar, h, icon, toast } from "../../dom.js";
import { DOCUMENTOS_PADRAO, PRAZO_DIAS_UTEIS, SECOES } from "../../shared/handoff.js";
import { somarDias } from "../../shared/tarefas.js";
import { campoSelect, rotulo } from "../campos.js";
import { dataBr } from "../documentos.js";

// Prazo: dias úteis de segunda a sexta (sem feriados) depois da assinatura.
function prazo(assinado) {
  let d = assinado;
  for (let n = 0; n < PRAZO_DIAS_UTEIS; ) {
    d = somarDias(d, 1);
    if (![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) n++;
  }
  return d;
}

function campo([k, tipo, , o = {}], v, team, ro) {
  const val = v[k];
  const ligar = (el, conv = (x) => x) => {
    el.addEventListener("input", () => (v[k] = conv(el.value)));
    return el;
  };
  if (tipo === "longo") return ligar(h("textarea", { class: "input", rows: k === "docsBoasVindas" ? 5 : 3, maxlength: 3000, disabled: ro }, val || ""));
  if (tipo === "opcao" || tipo === "pessoa") {
    const ops = tipo === "pessoa" ? team.map((p) => [p.id, p.name]) : o.opcoes;
    return campoSelect({ valor: val ?? "", opcoes: [["", "—"], ...ops], aoMudar: (x) => (v[k] = x), desabilitado: ro });
  }
  if (tipo === "marcar") {
    const lista = new Set(val || []);
    const caixas = o.opcoes.map(([c, t]) => {
      const cb = h("input", { type: "checkbox", checked: lista.has(c), disabled: ro });
      cb.addEventListener("change", () => {
        if (cb.checked) lista.add(c);
        else lista.delete(c);
        v[k] = o.opcoes.map(([x]) => x).filter((x) => lista.has(x));
      });
      return h("label", { class: "switch small" }, cb, t);
    });
    const outro = o.outro ? ligar(h("input", { class: "input", maxlength: 200, placeholder: "Outro (opcional)", value: v[`${k}Outro`] || "", disabled: ro })) : null;
    if (outro) outro.addEventListener("input", () => (v[`${k}Outro`] = outro.value));
    return h("div", { class: "stack-sm" }, h("div", { class: "row" }, caixas), outro);
  }
  const tipos = { email: "email", data: "date", valor: "number", inteiro: "number" };
  const num = tipo === "valor" || tipo === "inteiro";
  return ligar(
    h("input", { class: "input", type: tipos[tipo] || "text", value: val ?? "", maxlength: num ? null : 300, min: num ? 0 : null, step: tipo === "valor" ? "0.01" : num ? 1 : null, disabled: ro }),
    (x) => (num ? (x === "" ? null : Number(x)) : x),
  );
}

export async function cartaoHandoff(companyId, aoMudar) {
  const caixa = h("div", { class: "card" }, h("div", { class: "card-body" }, h("p", { class: "muted" }, "Carregando a ficha de handoff…")));
  let d;
  try {
    d = await api(`/api/tasks?view=handoff&company=${companyId}`);
  } catch (e) {
    colocar(caixa, h("div", { class: "card-body" }, h("p", { class: "text-danger" }, e.message)));
    return caixa;
  }
  const f = d.handoff;
  const enviada = f?.status === "enviada";
  const ro = !d.canEdit;
  const v = { docsBoasVindas: DOCUMENTOS_PADRAO, ...d.defaults, ...(f?.doc || {}) };
  const form = h("div", { class: "stack", hidden: enviada });

  async function salvar(botao, enviar) {
    if (enviar && !confirm(`Enviar a ficha? A equipe é avisada, o check-in D+7 entra na Agenda${d.emailReady && v.decisorEmail ? ` e ${v.decisorEmail} recebe o e-mail de boas-vindas` : ""}.`)) return;
    botao.disabled = true;
    try {
      const r = await api("/api/tasks", { action: "handoffSave", company: companyId, revision: f?.revision ?? null, doc: v, submit: enviar || enviada });
      toast(
        r.first
          ? r.welcome === false
            ? "Ficha enviada. O e-mail de boas-vindas não saiu: use o botão para tentar de novo."
            : "Ficha enviada. A equipe foi avisada."
          : "Ficha salva.",
      );
      aoMudar();
    } catch (e) {
      toast(e.message, "error");
      botao.disabled = false;
    }
  }
  async function boasVindas(botao) {
    botao.disabled = true;
    try {
      await api("/api/tasks", { action: "handoffWelcome", company: companyId });
      toast("E-mail de boas-vindas enviado.");
      aoMudar();
    } catch (e) {
      toast(e.message, "error");
      botao.disabled = false;
    }
  }

  colocar(
    form,
    SECOES.map(([titulo, campos]) =>
      h(
        "fieldset",
        { class: "stack-sm handoff-sec" },
        h("legend", { class: "small" }, h("strong", {}, titulo)),
        h("div", { class: "grid-cards" }, campos.map((c) => rotulo(`${c[2]}${c[3]?.obrig ? " *" : ""}`, campo(c, v, d.team, ro)))),
      ),
    ),
    h("p", { class: "muted small" }, "* obrigatório para enviar. O rascunho pode ficar incompleto."),
    ro
      ? h("p", { class: "muted small" }, "Quem edita Contratos preenche a ficha, no contrato assinado.")
      : h(
          "div",
          { class: "row" },
          h("span", { class: "grow" }),
          enviada
            ? h("button", { class: "btn btn-primary", type: "button", onclick: (e) => salvar(e.currentTarget, false) }, icon("check"), "Salvar alterações")
            : [
                h("button", { class: "btn", type: "button", onclick: (e) => salvar(e.currentTarget, false) }, "Salvar rascunho"),
                h("button", { class: "btn btn-primary", type: "button", onclick: (e) => salvar(e.currentTarget, true) }, icon("check"), "Enviar ficha"),
              ],
        ),
  );

  const situacao = enviada
    ? [
        h("p", {}, `Enviada em ${dataBr(f.submittedAt)}${f.submittedBy ? ` por ${f.submittedBy}` : ""}.`),
        h(
          "ul",
          { class: "small" },
          h("li", {}, f.checkin ? `Check-in D+7 na Agenda: ${dataBr(new Date(f.checkin.startsAt).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }))} às 10h.` : "Check-in D+7: apagado da Agenda."),
          h(
            "li",
            {},
            f.welcomeAt ? `Boas-vindas enviadas ao cliente em ${dataBr(f.welcomeAt)}.` : "Boas-vindas ainda não enviadas. ",
            !f.welcomeAt && d.emailReady && !ro ? h("button", { class: "btn btn-sm", type: "button", onclick: (e) => boasVindas(e.currentTarget) }, "Enviar boas-vindas") : null,
          ),
          h(
            "li",
            {},
            d.company.driveUrl
              ? ["Pasta no Drive: ", h("a", { href: d.company.driveUrl, target: "_blank", rel: "noopener noreferrer" }, "abrir"), f.driveAt ? " (criada pelo n8n; os anexos dos e-mails vão para a subpasta 10)." : "."]
              : "Pasta no Drive: o n8n cria em até 10 minutos (fluxo 7).",
          ),
          d.inbox ? h("li", {}, `E-mails e documentos do cliente: ${d.inbox}`) : null,
        ),
        h("div", { class: "row" }, h("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => (form.hidden = !form.hidden) }, "Ver ou editar a ficha")),
      ]
    : h(
        "div",
        { class: "alert alert-warn" },
        f ? "Rascunho salvo" : "Ficha ainda não preenchida",
        d.signedAt ? ` · prazo: ${dataBr(prazo(d.signedAt))} (${PRAZO_DIAS_UTEIS} dias úteis depois da assinatura).` : ".",
        ro ? " O Comercial preenche no contrato assinado." : null,
      );
  // Só consulta e ainda sem ficha: o formulário vazio não ajuda.
  if (ro && !f) form.hidden = true;

  colocar(
    caixa,
    h(
      "div",
      { class: "card-head" },
      h("div", {}, h("h2", {}, "Ficha de handoff"), h("p", { class: "muted small" }, "Comercial → Operações: o que a operação precisa saber da venda para um onboarding sem retrabalho.")),
      h("span", { class: `badge ${enviada ? "badge-ok" : "badge-warn"}` }, enviada ? "Enviada" : "Pendente"),
    ),
    h("div", { class: "card-body" }, situacao, form),
  );
  return caixa;
}
