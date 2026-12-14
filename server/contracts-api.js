// /api/contracts — módulo Contratos.
// GET  [?status=rascunho|enviado|assinado|cancelado|todos]   lista
//      ?id=<uuid>                                           um contrato (com modelo e dados da contratada)
//      ?setup=1                                             modelos e dados da contratada
// POST {action:"save", id?, revision?, contract}       cria ou altera um rascunho
//      {action:"fromProposal", proposal}               rascunho a partir de uma proposta
//      {action:"send", id, revision}                   monta o texto final, calcula o hash e cria o link
//      {action:"status", id, revision, status}         "rascunho" (desfaz o envio) ou "cancelado"
//      {action:"email", id}                            manda o link a quem assina, pelo n8n
//      {action:"settings", revision, doc}              dados da contratada (Fintria)
//      {action:"template", id?, revision?, name, body, active}
import { createHash } from "node:crypto";
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { mensagemN8n, webhookConfigurado } from "./n8n.js";
import { novoToken, origemDe, revisao, uuid, validar } from "./proposals-api.js";
import { readSession } from "./session.js";
import { camposDoContrato, contratoVazio, montarContrato, pendenciasDoContrato, validarContratada, validarContrato, validarModelo } from "../assets/js/shared/contratos.js";
import { planoDaProposta } from "../assets/js/shared/propostas.js";
import { hojeBrasil } from "../assets/js/shared/tarefas.js";

export const hashDoTexto = (t) => createHash("sha256").update(t, "utf8").digest("hex");
const docDe = (c) => ({ client: c.client, signer: c.signer, terms: c.terms });

// Texto final do contrato (o mesmo que a prévia da tela mostra).
export function textoDoContrato(c, hoje) {
  const dados = validarContrato({ ...c.doc, proposalId: c.proposalId, companyId: c.companyId, templateId: c.templateId });
  return montarContrato(c.template.body, camposDoContrato({ numero: c.number, ...dados }, c.settings, hoje));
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
        const plano = planoDaProposta(p);
        const setup = await rpc("contract_setup");
        const base = contratoVazio();
        const c = validar(validarContrato, {
          ...base,
          proposalId: p.id,
          companyId: p.companyId,
          templateId: setup.templates.find((t) => t.active)?.id || null,
          client: { ...base.client, ...p.client, address: base.client.address },
          signer: { name: p.client.contactName || (p.client.kind === "pf" ? p.client.legalName : ""), email: p.client.email || "" },
          terms: {
            ...base.terms,
            tableId: p.tableId,
            planId: plano?.id || null,
            planName: plano?.nome || "",
            services: plano ? [...plano.servicos.map((s) => s.nome), ...plano.extras] : [],
            monthly: plano?.preco || null,
            // Implantação do plano + serviços avulsos da proposta (cobranças únicas).
            setupFee: Math.round(((plano?.implantacao || 0) + (p.snapshot?.public?.totalAvulsos || 0)) * 100) / 100,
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
