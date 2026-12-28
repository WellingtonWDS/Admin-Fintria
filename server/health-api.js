// /api/health — tela Saúde do sistema (só administrador; o banco confere em system_health).
// GET → { expected: [migrações do repositório], health: {...} | null }
// health null = a migração 047 ainda não foi aplicada (a função não existe no banco).
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json } from "./http.js";
import { readSession } from "./session.js";
import { MIGRACOES } from "./migracoes.js";

export function createHealthHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET"]);
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);
      let health = null;
      try {
        health = await rpc("system_health");
      } catch (e) {
        if (e.status !== 404) throw e;
        // Sem a 047 a tela ainda mostra o que falta; a conferência de administrador fica com outra função.
        if (!(await rpc("get_identity"))?.isAdmin) throw new HttpError("Você não tem permissão para isso.", 403);
      }
      return json({ expected: MIGRACOES, health });
    } catch (error) {
      return errorResponse(error);
    }
  };
}
