// /api/comms — comunicações recebidas por e-mail (módulo Tarefas).
// GET  ?company=<id>[&status=pendente|tratada|todas]   de uma empresa (com endereço e bloqueios)
//      [?status=…]                                     de todas as empresas que a pessoa vê
// POST {action:"handle", id, status:"tratada"|"pendente", note?} | {action:"assign", id, company} |
//      {action:"block", company|null, sender, block:true|false} | {action:"key", company, key}
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { enderecoRecebimento, n8nConfigurado } from "./n8n.js";
import { readSession } from "./session.js";
import { lerRemetente } from "../assets/js/shared/comunicacoes.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v, rotulo) => {
  if (typeof v !== "string" || !UUID.test(v)) throw new HttpError(`${rotulo} inválida.`, 400);
  return v.toLowerCase();
};

export function createCommsHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 4096) : null;
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);

      if (request.method === "GET") {
        const p = new URL(request.url).searchParams;
        const company = p.get("company") ? uuid(p.get("company"), "Empresa") : null;
        const status = p.get("status") || "pendente";
        if (!["pendente", "tratada", "todas"].includes(status)) throw new HttpError("Situação inválida.", 400);
        const d = await rpc("comms_list", { p_company: company, p_status: status });
        return json({
          ...d,
          inbox: d.inbox ? { ...d.inbox, address: enderecoRecebimento(env, d.inbox.key) } : null,
          inboxReady: !!enderecoRecebimento(env, "x") && n8nConfigurado(env),
        });
      }

      if (body.action === "handle") {
        if (body.note !== undefined && typeof body.note !== "string") throw new HttpError("Observação inválida.", 400);
        return json({ item: await rpc("comms_handle", { p_id: uuid(body.id, "Comunicação"), p_status: body.status, p_note: (body.note || "").trim() }) });
      }
      if (body.action === "assign") {
        return json({ item: await rpc("comms_assign", { p_id: uuid(body.id, "Comunicação"), p_company: uuid(body.company, "Empresa") }) });
      }
      if (body.action === "block") {
        let sender;
        try {
          sender = lerRemetente(body.sender);
        } catch (e) {
          throw new HttpError(e.message, 400);
        }
        await rpc("inbox_block", { p_company: body.company ? uuid(body.company, "Empresa") : null, p_sender: sender, p_block: body.block !== false });
        return json({ ok: true });
      }
      if (body.action === "key") {
        const key = await rpc("inbox_key_save", { p_company: uuid(body.company, "Empresa"), p_key: String(body.key ?? "") });
        return json({ key, address: enderecoRecebimento(env, key) });
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
