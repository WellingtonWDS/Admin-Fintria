// /api/support — módulo Apoio: anotações, atas, links e senhas salvas.
// GET  ?view=overview                       empresas com a contagem de itens
//      ?view=company&company=<id>|general   itens e senhas (sem o conteúdo das senhas)
//      ?view=history&id=<senha>             histórico de uma senha (administradores)
// POST {action:"itemSave", id?, revision?, company?, item} | {action:"itemDelete", id, revision}
//      {action:"secretSave", id?, revision?, company?, secret} | {action:"secretDelete", id, revision}
//      {action:"reveal", id, purpose:"copiar"|"exibir"}   devolve a senha e registra o acesso
import { randomUUID } from "node:crypto";
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { readSession } from "./session.js";
import { createVault } from "./vault.js";
import { validarItemApoio, validarSenha } from "../assets/js/shared/apoio.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v, rotulo) => {
  if (typeof v !== "string" || !UUID.test(v)) throw new HttpError(`${rotulo} inválida.`, 400);
  return v.toLowerCase();
};
const empresa = (v) => (v === null || v === undefined || v === "" || v === "general" ? null : uuid(v, "Empresa"));
const revisao = (v) => {
  if (!Number.isSafeInteger(v) || v < 1) throw new HttpError("Revisão inválida.", 400);
  return v;
};
const validar = (fn, ...a) => {
  try {
    return fn(...a);
  } catch (e) {
    throw new HttpError(e.message || "Dados inválidos.", 400);
  }
};

export function createSupportHandler({ env, fetchImpl = fetch, now = Date.now }) {
  const vault = createVault(env);
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 65536) : null;
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);

      if (request.method === "GET") {
        const p = new URL(request.url).searchParams;
        const view = p.get("view") || "overview";
        if (view === "overview") return json({ ...(await rpc("support_overview")), vault: vault.configurado });
        if (view === "company") return json({ ...(await rpc("support_list", { p_company: empresa(p.get("company")) })), vault: vault.configurado });
        if (view === "history") return json({ history: await rpc("support_secret_history", { p_id: uuid(p.get("id"), "Senha") }) });
        throw new HttpError("Consulta inválida.", 400);
      }

      if (body.action === "itemSave") {
        const i = validar(validarItemApoio, body.item);
        const id = body.id ? uuid(body.id, "Item") : null;
        const item = await rpc("support_item_save", {
          p_id: id,
          p_revision: id ? revisao(body.revision) : null,
          p_company: empresa(body.company),
          p_kind: i.kind,
          p_title: i.title,
          p_body: i.body,
          p_url: i.url,
          p_date: i.date,
          p_participants: i.participants,
          p_pinned: i.pinned,
        });
        return json({ item }, id ? 200 : 201);
      }
      if (body.action === "itemDelete") {
        await rpc("support_item_delete", { p_id: uuid(body.id, "Item"), p_revision: revisao(body.revision) });
        return json({ ok: true });
      }
      if (body.action === "secretSave") {
        const criando = !body.id;
        const s = validar(validarSenha, body.secret, criando);
        const id = criando ? randomUUID() : uuid(body.id, "Senha");
        const secret = await rpc("support_secret_save", {
          p_id: id,
          p_create: criando,
          p_revision: criando ? null : revisao(body.revision),
          p_company: empresa(body.company),
          p_title: s.title,
          p_url: s.url,
          p_login: s.login,
          p_notes: s.notes,
          p_restricted: s.restricted,
          // Só cifra depois de validar; a senha em texto nunca vai ao banco.
          p_cipher: s.secret ? vault.cifrar(s.secret, id) : null,
        });
        return json({ secret }, criando ? 201 : 200);
      }
      if (body.action === "secretDelete") {
        await rpc("support_secret_delete", { p_id: uuid(body.id, "Senha"), p_revision: revisao(body.revision) });
        return json({ ok: true });
      }
      if (body.action === "reveal") {
        const id = uuid(body.id, "Senha");
        if (!["copiar", "exibir"].includes(body.purpose)) throw new HttpError("Ação inválida.", 400);
        if (!vault.configurado) vault.decifrar("", id); // mensagem de cofre não configurado
        const r = await rpc("support_secret_reveal", { p_id: id, p_purpose: body.purpose });
        return json({ secret: vault.decifrar(r.cipher, id) });
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
