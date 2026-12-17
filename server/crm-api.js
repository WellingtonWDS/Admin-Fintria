// /api/crm — módulo CRM.
// GET  (sem parâmetros)   funil: leads, equipe e permissões
//      ?id=<uuid>         um lead com atividades, histórico e propostas
// POST {action:"save", id?, revision?, lead}               cria ou altera os dados do lead
//      {action:"stage", id, revision, stage, reason?}      muda de etapa (perdido exige o motivo)
//      {action:"delete", id}                               apaga o lead (sai do funil e da Agenda)
//      {action:"note", id, text}                           anotação no histórico
//      {action:"activity", id?, leadId, activity}          atividade nova ou alterada (com data: vai para a Agenda)
//      {action:"activityDone", id, done}                   marca ou desmarca como feita
//      {action:"activityDelete", id}
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { revisao, uuid, validar } from "./proposals-api.js";
import { readSession } from "./session.js";
import { ETAPAS_CRM, validarAtividade, validarLead } from "../assets/js/shared/crm.js";

export function createCrmHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 32768) : null;
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);

      if (request.method === "GET") {
        const id = new URL(request.url).searchParams.get("id");
        return json(id ? { lead: await rpc("crm_lead_get", { p_id: uuid(id, "Lead") }) } : await rpc("crm_load"));
      }

      const id = () => uuid(body.id, "Lead");
      if (body.action === "save") {
        const novo = body.id === null || body.id === undefined;
        const lead = await rpc("crm_lead_save", {
          p_id: novo ? null : id(),
          p_revision: novo ? null : revisao(body.revision),
          p_doc: validar(validarLead, body.lead),
        });
        return json({ lead }, novo ? 201 : 200);
      }
      if (body.action === "stage") {
        if (!ETAPAS_CRM.some(([k]) => k === body.stage)) throw new HttpError("Etapa inválida.", 400);
        const motivo = typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
        return json({ lead: await rpc("crm_lead_stage", { p_id: id(), p_revision: revisao(body.revision), p_stage: body.stage, p_reason: motivo }) });
      }
      if (body.action === "delete") {
        await rpc("crm_lead_delete", { p_id: id() });
        return json({ ok: true });
      }
      if (body.action === "note") {
        if (typeof body.text !== "string") throw new HttpError("Escreva a anotação.", 400);
        return json({ lead: await rpc("crm_note", { p_id: id(), p_text: body.text.trim() }) });
      }
      if (body.action === "activity") {
        const a = validar(validarAtividade, body.activity);
        const novo = body.id === null || body.id === undefined;
        return json({
          lead: await rpc("crm_activity_save", {
            p_id: novo ? null : uuid(body.id, "Atividade"),
            p_lead: novo ? uuid(body.leadId, "Lead") : null,
            p_kind: a.kind,
            p_description: a.description,
            p_due_local: a.due,
            p_owner: a.ownerId,
          }),
        });
      }
      if (body.action === "activityDone") return json({ lead: await rpc("crm_activity_done", { p_id: uuid(body.id, "Atividade"), p_done: body.done === true }) });
      if (body.action === "activityDelete") return json({ lead: await rpc("crm_activity_delete", { p_id: uuid(body.id, "Atividade") }) });
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
