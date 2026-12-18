// /api/auth — GET: quem está logado; POST {action:"login"|"logout"} e {action:"mfa", ticket, code, remember?}
// (segunda etapa: login devolve {mfa: true, ticket} para quem tem a verificação em duas etapas;
// com o código certo, o aparelho fica guardado por 7 dias e o login nele só pede a senha).
import { createIdentity } from "./identity.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { clearCookie, configured, deviceCookie, issueSession, readDeviceCookie, readSession, sessionCookie } from "./session.js";

export function createAuthHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      if (!configured(env)) throw new HttpError("Acesso indisponível: configure AUTH_SESSION_SECRET.", 503);
      const identity = createIdentity(env, { fetchImpl, now });
      const session = await readSession(request.headers.get("cookie"), env, now());

      if (request.method === "GET") {
        if (!session) return json({ error: "Sessão expirada. Entre novamente." }, 401, { "Set-Cookie": clearCookie(request) });
        try {
          const user = await identity.getIdentity(session);
          return json({ user, expiresAt: session.exp, serverNow: now() });
        } catch (error) {
          return errorResponse(error, error.status === 401 ? { "Set-Cookie": clearCookie(request) } : {});
        }
      }

      const body = await readWrite(request, 1024);
      if (body.action === "logout") {
        if (session)
          try {
            await identity.logout(session);
          } catch (error) {
            if (error.status !== 401) throw error;
          }
        return json({ ok: true }, 200, { "Set-Cookie": clearCookie(request) });
      }
      if (body.action !== "login" && body.action !== "mfa") throw new HttpError("Ação inválida.", 400);
      const s =
        body.action === "mfa"
          ? await identity.loginMfa(body.ticket, body.code, { guardarAparelho: body.remember !== false })
          : await identity.login(body.email, body.password, readDeviceCookie(request.headers.get("cookie")));
      if (s.mfa) return json({ mfa: true, ticket: s.ticket });
      const token = await issueSession(env, s, now());
      const expiresAt = Math.min(s.expiresAt, now() + 12 * 3600 * 1000);
      const r = json({ expiresAt, serverNow: now(), ...(Number.isInteger(s.recoveryLeft) ? { recoveryLeft: s.recoveryLeft } : {}) }, 200, { "Set-Cookie": sessionCookie(request, token, expiresAt, now()) });
      if (s.deviceToken) r.headers.append("Set-Cookie", deviceCookie(request, s.deviceToken));
      return r;
    } catch (error) {
      return errorResponse(error);
    }
  };
}
