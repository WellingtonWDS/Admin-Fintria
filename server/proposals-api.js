// /api/proposals — módulo Propostas.
// GET  [?status=rascunho|enviada|aceita|recusada|cancelada|todas]   lista
//      ?id=<uuid>                                                   uma proposta
// POST {action:"save", id?, revision?, proposal, leadId?}   cria ou altera um rascunho (preços recalculados aqui);
//                                                    leadId (só na nova) liga a proposta ao lead do CRM
//      {action:"send", id, revision}               congela os preços e cria o link do cliente
//      {action:"status", id, revision, status}     "rascunho" (desfaz o envio) ou "cancelada"
//      {action:"duplicate", id}                    cópia em rascunho
//      {action:"email", id}                        manda o link ao cliente pelo n8n
import { randomBytes } from "node:crypto";
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { mensagemN8n, webhookConfigurado } from "./n8n.js";
import { readSession } from "./session.js";
import { validarCustos, validarTabela } from "../assets/js/shared/precificacao.js";
import { VALIDADE_PADRAO_DIAS, montarOferta, validarProposta } from "../assets/js/shared/propostas.js";
import { hojeBrasil, somarDias } from "../assets/js/shared/tarefas.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const novoToken = () => randomBytes(32).toString("base64url");
export const origemDe = (env, request) => (env.APP_ORIGIN || new URL(request.url).origin).replace(/\/$/, "");

export const uuid = (v, rotulo) => {
  if (typeof v !== "string" || !UUID.test(v)) throw new HttpError(`${rotulo} inválida.`, 400);
  return v.toLowerCase();
};
export const revisao = (v) => {
  if (!Number.isSafeInteger(v) || v < 1) throw new HttpError("Revisão inválida.", 400);
  return v;
};
export function validar(fn, ...args) {
  try {
    return fn(...args);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(e.message || "Dados inválidos.", 400);
  }
}

// Recalcula os preços com o Custo da hora e a tabela atuais.
async function calcular(rpc, proposta) {
  const geral = await rpc("pricing_overview");
  const custos = validar(() => {
    try {
      return validarCustos(geral.costs.doc);
    } catch (e) {
      throw new HttpError(`Confira o Custo da hora na Precificação: ${e.message}`, 400);
    }
  });
  const t = await rpc("pricing_get_table", { p_id: proposta.tableId });
  const tabela = validar(validarTabela, t.doc);
  const planos = new Set(tabela.planos.map((p) => p.id));
  if (proposta.offers.some((o) => !planos.has(o.planId))) throw new HttpError("Um dos planos escolhidos não existe mais na tabela. Revise os planos.", 400);
  return { ...montarOferta(custos, tabela, proposta), tableName: t.name, tableRevision: t.revision };
}

const docDe = (p) => ({
  answers: p.answers,
  offers: p.offers,
  intro: p.intro,
  conditions: p.conditions,
  discountPct: p.discountPct,
  recommendedPlanId: p.recommendedPlanId,
  installments: p.installments,
});
const propostaDe = (r) => ({ client: r.client, companyId: r.companyId, tableId: r.tableId, validUntil: r.validUntil, ...r.doc });

export function createProposalsHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 65536) : null;
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);

      if (request.method === "GET") {
        const p = new URL(request.url).searchParams;
        if (p.get("id")) return json({ proposal: await rpc("proposal_get", { p_id: uuid(p.get("id"), "Proposta") }), emailReady: webhookConfigurado(env) });
        const status = p.get("status") || "todas";
        if (!["rascunho", "enviada", "aceita", "recusada", "cancelada", "todas"].includes(status)) throw new HttpError("Situação inválida.", 400);
        return json(await rpc("proposals_list", { p_status: status }));
      }

      if (body.action === "save") {
        const novo = body.id === null || body.id === undefined;
        const p = validar(validarProposta, body.proposal);
        const snapshot = await calcular(rpc, p);
        const proposal = await rpc("proposal_save", {
          p_id: novo ? null : uuid(body.id, "Proposta"),
          p_revision: novo ? null : revisao(body.revision),
          p_client: p.client,
          p_company: p.companyId,
          p_table: p.tableId,
          p_valid_until: p.validUntil,
          p_doc: docDe(p),
          p_snapshot: snapshot,
        });
        // Proposta nova feita a partir de um lead do CRM: liga os dois (proposta enviada ou aceita move o lead no funil).
        if (novo && body.leadId) await rpc("crm_link_proposal", { p_lead: uuid(body.leadId, "Lead"), p_proposal: proposal.id });
        return json({ proposal }, novo ? 201 : 200);
      }
      if (body.action === "send") {
        const id = uuid(body.id, "Proposta");
        const atual = await rpc("proposal_get", { p_id: id });
        const p = validar(validarProposta, propostaDe(atual));
        if (!p.offers.length) throw new HttpError("Escolha ao menos um plano para oferecer.", 400);
        const snapshot = await calcular(rpc, p);
        return json({ proposal: await rpc("proposal_send", { p_id: id, p_revision: revisao(body.revision), p_snapshot: snapshot, p_token: novoToken() }) });
      }
      if (body.action === "status") {
        return json({ proposal: await rpc("proposal_status", { p_id: uuid(body.id, "Proposta"), p_revision: revisao(body.revision), p_status: body.status }) });
      }
      if (body.action === "duplicate") {
        const validade = somarDias(hojeBrasil(new Date(now())), VALIDADE_PADRAO_DIAS);
        return json({ proposal: await rpc("proposal_duplicate", { p_id: uuid(body.id, "Proposta"), p_valid_until: validade }) }, 201);
      }
      if (body.action === "email") {
        const p = await rpc("proposal_get", { p_id: uuid(body.id, "Proposta") });
        if (!p.canEdit) throw new HttpError("Você não tem permissão para isso.", 403);
        if (p.status !== "enviada" || !p.token) throw new HttpError("Envie a proposta antes de mandar o link.", 400);
        if (!p.client.email) throw new HttpError("Informe o e-mail do contato na proposta.", 400);
        if (!webhookConfigurado(env)) throw new HttpError("Envio de e-mail indisponível: a integração com o n8n não está configurada. Copie o link e mande ao cliente.", 503);
        const ok = await mensagemN8n(
          { env, fetchImpl, now },
          {
            type: "cliente.proposta",
            recipient: { name: p.client.contactName || p.client.legalName, email: p.client.email },
            data: { number: p.number, client: p.client.legalName, validUntil: p.validUntil, from: p.createdBy },
            link: `${origemDe(env, request)}/cliente.html#proposta/${p.token}`,
          },
        );
        if (!ok) throw new HttpError("O n8n não confirmou o envio. Tente de novo ou copie o link.", 503);
        return json({ ok: true });
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
