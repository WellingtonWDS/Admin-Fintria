// /api/account — dados da própria conta.
// GET  ?view=prefs                                        avisos por e-mail (do n8n)
// POST {action:"changePassword", currentPassword, newPassword} | {action:"prefs", events, digest}
import { createDb } from "./db.js";
import { createIdentity } from "./identity.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { readSession } from "./session.js";

export function createAccountHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 1024) : null;
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      if (request.method === "GET") {
        if (new URL(request.url).searchParams.get("view") !== "prefs") throw new HttpError("Consulta inválida.", 400);
        return json({ prefs: await createDb(env, { fetchImpl, now }).actor(session)("notify_prefs_get") });
      }
      if (body.action === "prefs") {
        if (typeof body.events !== "boolean" || typeof body.digest !== "boolean") throw new HttpError("Preferências inválidas.", 400);
        return json({ prefs: await createDb(env, { fetchImpl, now }).actor(session)("notify_prefs_save", { p_events: body.events, p_digest: body.digest }) });
      }
      if (body.action !== "changePassword") throw new HttpError("Ação inválida.", 400);
      await createIdentity(env, { fetchImpl, now }).changePassword(session, body.currentPassword, body.newPassword);
      return json({ ok: true });
    } catch (error) {
      return errorResponse(error);
    }
  };
}
