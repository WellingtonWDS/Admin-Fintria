// /api/account — POST {action:"changePassword", currentPassword, newPassword}.
import { createIdentity } from "./identity.js";
import { HttpError, errorResponse, json, readWrite } from "./http.js";
import { readSession } from "./session.js";

export function createAccountHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      const body = await readWrite(request, 1024);
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      if (body.action !== "changePassword") throw new HttpError("Ação inválida.", 400);
      await createIdentity(env, { fetchImpl, now }).changePassword(session, body.currentPassword, body.newPassword);
      return json({ ok: true });
    } catch (error) {
      return errorResponse(error);
    }
  };
}
