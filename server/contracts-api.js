// /api/contracts — módulo Contratos.
// GET  [?status=rascunho|enviado|assinado|cancelado|todos]   lista
//      ?id=<uuid>                                           um contrato (com modelo e dados da contratada)
//      ?setup=1                                             modelos e dados da contratada
//      ?due=30                                              reajustes a fazer e projetos terminando (dias à frente)
//      ?adjustments=<uuid>                                  reajustes de um contrato
// POST {action:"save", id?, revision?, contract}       cria ou altera um rascunho
//      {action:"fromProposal", proposal}               rascunho a partir de uma proposta
//      {action:"send", id, revision}                   monta o texto final, calcula o hash e cria o link
//      {action:"status", id, revision, status}         "rascunho" (desfaz o envio) ou "cancelado"
//      {action:"email", id}                            manda o link a quem assina, pelo n8n
//      {action:"settings", revision, doc}              dados da contratada (Fintria)
//      {action:"template", id?, revision?, name, body, active}
//      {action:"adjust", id, due, pct, templateId, notify}  reajuste anual: aditivo + nova mensalidade
//      {action:"adjustSkip", id, due}                  reajuste tratado fora do sistema
//      {action:"adjustNotify", id, adjustment}         manda o aditivo ao cliente, pelo n8n
//      {action:"sendCopy", id}                          reenvia ao cliente a cópia do contrato assinado
//      {action:"stageDone", id, index}                 etapa aceita: lança a parcela ligada a ela
//      GET ?installments=<uuid>                         parcelas do projeto e se já foram lançadas
//      GET ?events=<uuid>                               registro de assinatura (trilha e evidências)
import { createHash } from "node:crypto";
import { enviarCopiaAssinada } from "./contract-copy.js";
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { mensagemN8n, webhookConfigurado } from "./n8n.js";
import { novoToken, origemDe, revisao, uuid, validar } from "./proposals-api.js";
import { readSession } from "./session.js";
import {
  camposDoContrato,
  contratoVazio,
  modeloPadrao,
  montarContrato,
  pendenciasDoContrato,
  problemaDoModelo,
  percentualValido,
  validarContratada,
  validarContrato,
  validarModelo,
  valorReajustado,
} from "../assets/js/shared/contratos.js";
import { isoValida } from "../assets/js/shared/tarefas.js";
import { planoDaProposta } from "../assets/js/shared/propostas.js";
import { hojeBrasil } from "../assets/js/shared/tarefas.js";

export const hashDoTexto = (t) => createHash("sha256").update(t, "utf8").digest("hex");
const docDe = (c) => ({ client: c.client, signer: c.signer, terms: c.terms });

// Texto final do contrato (o mesmo que a prévia da tela mostra).
export function textoDoContrato(c, hoje) {
  const dados = validarContrato({ ...c.doc, proposalId: c.proposalId, companyId: c.companyId, templateId: c.templateId });
  return montarContrato(c.template.body, camposDoContrato({ numero: c.number, ...dados }, c.settings, hoje));
}

// Texto do aditivo de reajuste (mesmos campos do contrato + reajuste.*).
export function textoDoAditivo(c, modelo, reajuste, hoje) {
  const dados = validarContrato({ ...c.doc, proposalId: c.proposalId, companyId: c.companyId, templateId: c.templateId });
  return montarContrato(modelo.body, camposDoContrato({ numero: c.number, ...dados }, c.settings, hoje, reajuste));
}

const dataIso = (v, rotulo) => {
  if (typeof v !== "string" || !isoValida(v)) throw new HttpError(`${rotulo}: data inválida.`, 400);
  return v;
};

// Manda o aditivo a quem assinou o contrato. Devolve o reajuste marcado como avisado.
async function avisarReajuste(deps, rpc, c, a) {
  if (!webhookConfigurado(deps.env)) throw new HttpError("Envio de e-mail indisponível: a integração com o n8n não está configurada.", 503);
  if (!c.signer?.email) throw new HttpError("O contrato não tem e-mail de quem assina.", 400);
  const ok = await mensagemN8n(deps, {
    type: "cliente.reajuste",
    recipient: { name: c.signer.name, email: c.signer.email },
    data: {
      number: c.number,
      client: c.client.legalName,
      contractor: c.settings?.legalName || "",
      dueOn: a.dueOn,
      startsOn: a.startsOn,
      index: Number(a.indexPct),
      previous: Number(a.oldAmount),
      amount: Number(a.newAmount),
      text: a.body,
      hash: a.hash,
    },
  });
  if (!ok) throw new HttpError("O n8n não confirmou o envio. Tente de novo.", 503);
  return rpc("contract_adjustment_notified", { p_id: a.id, p_to: c.signer.email });
}

export function createContractsHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 262144) : null;
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);

      if (request.method === "GET") {
        const p = new URL(request.url).searchParams;
        if (p.get("id")) return json({ contract: await rpc("contract_get", { p_id: uuid(p.get("id"), "Contrato") }), emailReady: webhookConfigurado(env) });
        if (p.get("setup")) return json(await rpc("contract_setup"));
        if (p.get("due")) {
          const dias = Number(p.get("due"));
          if (!Number.isInteger(dias) || dias < 0 || dias > 366) throw new HttpError("Prazo inválido.", 400);
          return json({ ...(await rpc("contract_adjustments_due", { p_days: dias })), emailReady: webhookConfigurado(env) });
        }
        if (p.get("adjustments")) return json(await rpc("contract_adjustments_list", { p_contract: uuid(p.get("adjustments"), "Contrato") }));
        if (p.get("events")) return json(await rpc("contract_events", { p_contract: uuid(p.get("events"), "Contrato") }));
        if (p.get("installments")) return json(await rpc("contract_installments", { p_contract: uuid(p.get("installments"), "Contrato") }));
        const status = p.get("status") || "todos";
        if (!["rascunho", "enviado", "assinado", "cancelado", "todos"].includes(status)) throw new HttpError("Situação inválida.", 400);
        return json(await rpc("contracts_list", { p_status: status }));
      }

      if (body.action === "save") {
        const novo = body.id === null || body.id === undefined;
        const c = validar(validarContrato, body.contract);
        const contract = await rpc("contract_save", {
          p_id: novo ? null : uuid(body.id, "Contrato"),
          p_revision: novo ? null : revisao(body.revision),
          p_proposal: c.proposalId,
          p_company: c.companyId,
          p_template: c.templateId,
          p_doc: docDe(c),
        });
        return json({ contract }, novo ? 201 : 200);
      }

      if (body.action === "fromProposal") {
        const p = await rpc("proposal_get", { p_id: uuid(body.proposal, "Proposta") });
        if (p.valuesHidden) throw new HttpError("Para criar o contrato pela proposta é preciso editar Propostas.", 403);
        const plano = planoDaProposta(p);
        const setup = await rpc("contract_setup");
        const base = contratoVazio();
        const c = validar(validarContrato, {
          ...base,
          proposalId: p.id,
          companyId: p.companyId,
          // Modelo do tipo de cobrança (projeto ou mensal); nunca o de aditivo de reajuste.
          templateId: modeloPadrao(setup.templates, { projeto: p.snapshot?.public?.modalidade === "projeto", pf: p.client?.kind === "pf" }),
          client: { ...base.client, ...p.client, address: base.client.address },
          signer: { name: p.client.contactName || (p.client.kind === "pf" ? p.client.legalName : ""), email: p.client.email || "" },
          terms: {
            ...base.terms,
            tableId: p.tableId,
            planId: plano?.id || null,
            planName: plano?.nome || "",
            services: plano ? [...plano.servicos.map((s) => s.nome), ...plano.extras] : [],
            billing: p.snapshot?.public?.modalidade === "projeto" ? "projeto" : "mensal",
            monthly: plano?.preco || null,
            // Implantação do plano + serviços avulsos da proposta (cobranças únicas).
            setupFee: Math.round(((plano?.implantacao || 0) + (p.snapshot?.public?.totalAvulsos || 0)) * 100) / 100,
            // Parcelas da proposta: valores prontos; os vencimentos se definem no contrato.
            // Parcelas da proposta: a 1ª na assinatura; as demais, após a aceitação da etapa de mesmo número.
            installments:
              plano?.parcelas?.length > 1
                ? plano.parcelas.map((amount, i) => (i === 0 ? { trigger: "assinatura", stage: null, dueDate: null, amount } : { trigger: "etapa", stage: i + 1, dueDate: null, amount }))
                : [],
          },
        });
        const contract = await rpc("contract_save", { p_id: null, p_revision: null, p_proposal: c.proposalId, p_company: c.companyId, p_template: c.templateId, p_doc: docDe(c) });
        return json({ contract }, 201);
      }

      if (body.action === "send") {
        const c = await rpc("contract_get", { p_id: uuid(body.id, "Contrato") });
        if (c.status !== "rascunho") throw new HttpError("Este contrato já foi enviado.", 409);
        if (!c.template) throw new HttpError("Escolha o modelo do contrato.", 400);
        const dados = validar(validarContrato, { ...c.doc, proposalId: c.proposalId, companyId: c.companyId, templateId: c.templateId });
        const faltam = pendenciasDoContrato(dados, c.settings);
        const problema = problemaDoModelo(dados.client, c.template, (await rpc("contract_setup")).templates);
        if (problema) faltam.push(problema);
        if (faltam.length) throw new HttpError(`Para enviar, preencha: ${faltam.join("; ")}.`, 400);
        const texto = textoDoContrato(c, hojeBrasil(new Date(now())));
        const contract = await rpc("contract_send", { p_id: c.id, p_revision: revisao(body.revision), p_body: texto, p_hash: hashDoTexto(texto), p_token: novoToken() });
        return json({ contract });
      }
      if (body.action === "status") {
        return json({ contract: await rpc("contract_status", { p_id: uuid(body.id, "Contrato"), p_revision: revisao(body.revision), p_status: body.status }) });
      }
      if (body.action === "email") {
        const c = await rpc("contract_get", { p_id: uuid(body.id, "Contrato") });
        if (!c.canEdit) throw new HttpError("Você não tem permissão para isso.", 403);
        if (c.status !== "enviado" || !c.token) throw new HttpError("Envie o contrato antes de mandar o link.", 400);
        if (!webhookConfigurado(env)) throw new HttpError("Envio de e-mail indisponível: a integração com o n8n não está configurada. Copie o link e mande ao cliente.", 503);
        const ok = await mensagemN8n(
          { env, fetchImpl, now },
          {
            type: "cliente.contrato",
            recipient: { name: c.signer.name, email: c.signer.email },
            data: { number: c.number, client: c.client.legalName, contractor: c.settings?.legalName || "", from: c.createdBy },
            link: `${origemDe(env, request)}/cliente.html#contrato/${c.token}`,
          },
        );
        if (!ok) throw new HttpError("O n8n não confirmou o envio. Tente de novo ou copie o link.", 503);
        return json({ ok: true });
      }
      if (body.action === "adjust" || body.action === "adjustSkip") {
        const c = await rpc("contract_get", { p_id: uuid(body.id, "Contrato") });
        if (!c.canEdit) throw new HttpError("Você não tem permissão para isso.", 403);
        const due = dataIso(body.due, "Data-base");
        if (body.action === "adjustSkip") {
          const adjustment = await rpc("contract_adjust", { p_contract: c.id, p_due: due, p_skip: true, p_pct: null, p_new: null, p_template: null, p_body: null, p_hash: null });
          return json({ adjustment });
        }
        const pct = validar(percentualValido, body.pct);
        const setup = await rpc("contract_setup");
        const modelo = setup.templates.find((t) => t.id === body.templateId);
        if (!modelo) throw new HttpError("Escolha o modelo do aditivo.", 400);
        const pendente = (await rpc("contract_adjustments_due", { p_days: 30 })).adjustments.find((x) => x.contractId === c.id && x.dueOn === due);
        if (!pendente) throw new HttpError("Este reajuste não está na lista dos próximos 30 dias. Recarregue a página.", 409);
        const reajuste = { dueOn: due, pct, oldAmount: Number(pendente.currentAmount), newAmount: valorReajustado(pendente.currentAmount, pct) };
        const texto = textoDoAditivo(c, modelo, reajuste, hojeBrasil(new Date(now())));
        let adjustment = await rpc("contract_adjust", {
          p_contract: c.id,
          p_due: due,
          p_skip: false,
          p_pct: pct,
          p_new: reajuste.newAmount,
          p_template: modelo.id,
          p_body: texto,
          p_hash: hashDoTexto(texto),
        });
        let aviso = null;
        if (body.notify === true) {
          try {
            adjustment = { ...adjustment, ...(await avisarReajuste({ env, fetchImpl, now }, rpc, c, adjustment)) };
          } catch (e) {
            aviso = e.message;
          }
        }
        return json({ adjustment, emailError: aviso }, 201);
      }
      if (body.action === "adjustNotify") {
        const c = await rpc("contract_get", { p_id: uuid(body.id, "Contrato") });
        if (!c.canEdit) throw new HttpError("Você não tem permissão para isso.", 403);
        const a = (await rpc("contract_adjustments_list", { p_contract: c.id })).items.find((x) => x.id === body.adjustment);
        if (!a || a.skipped) throw new HttpError("Reajuste não encontrado.", 404);
        return json({ adjustment: await avisarReajuste({ env, fetchImpl, now }, rpc, c, a) });
      }
      if (body.action === "stageDone") {
        const indice = Number(body.index);
        if (!Number.isInteger(indice) || indice < 1 || indice > 24) throw new HttpError("Parcela inválida.", 400);
        return json(await rpc("contract_stage_done", { p_contract: uuid(body.id, "Contrato"), p_index: indice }));
      }
      if (body.action === "sendCopy") {
        const c = await rpc("contract_get", { p_id: uuid(body.id, "Contrato") });
        if (!c.canEdit) throw new HttpError("Você não tem permissão para isso.", 403);
        if (c.status !== "assinado" || !c.token) throw new HttpError("Só é possível mandar a cópia de um contrato assinado.", 400);
        if (!webhookConfigurado(env)) throw new HttpError("Envio de e-mail indisponível: a integração com o n8n não está configurada.", 503);
        const int = createDb(env, { fetchImpl, now }).integration;
        const pub = await int("pub_contract", { p_token: c.token, p_view: false });
        const ok = await enviarCopiaAssinada({ env, fetchImpl, now }, int, pub, c.token, `${origemDe(env, request)}/cliente.html#contrato/${c.token}`);
        if (!ok) throw new HttpError("O n8n não confirmou o envio. Tente de novo.", 503);
        return json({ ok: true, sentTo: c.signer.email });
      }
      if (body.action === "settings") {
        return json({ settings: await rpc("contract_settings_save", { p_revision: revisao(body.revision), p_doc: validar(validarContratada, body.doc) }) });
      }
      if (body.action === "template") {
        const novo = body.id === null || body.id === undefined;
        const m = validar(validarModelo, body);
        const template = await rpc("contract_template_save", {
          p_id: novo ? null : uuid(body.id, "Modelo"),
          p_revision: novo ? null : revisao(body.revision),
          p_name: m.name,
          p_body: m.body,
          p_active: m.active,
        });
        return json({ template }, novo ? 201 : 200);
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
