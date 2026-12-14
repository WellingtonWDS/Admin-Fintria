// /api/account — dados da própria conta.
// GET  ?view=prefs                                        avisos por e-mail (do n8n)
//      ?view=reminders                                    lembretes de tempo, aparelhos inscritos e chave pública do Web Push
// POST {action:"changePassword", currentPassword, newPassword} | {action:"prefs", events, digest}
//      {action:"reminders", prefs} | {action:"pushSubscribe", endpoint, p256dh, auth}
//      {action:"pushUnsubscribe", endpoint?} | {action:"pushTest"}
import { createDb } from "./db.js";
import { createIdentity } from "./identity.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { enviarParaAparelhos } from "./lembretes.js";
import { readSession } from "./session.js";
import { vapidConfigurado } from "./webpush.js";

const B64 = /^[A-Za-z0-9_-]+$/;

export function createAccountHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 4096) : null;
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = (nome, args) => createDb(env, { fetchImpl, now }).actor(session)(nome, args);
      if (request.method === "GET") {
        const view = new URL(request.url).searchParams.get("view");
        if (view === "reminders") return json({ ...(await rpc("reminders_get")), publicKey: vapidConfigurado(env) ? env.VAPID_PUBLIC_KEY : null });
        if (view !== "prefs") throw new HttpError("Consulta inválida.", 400);
        return json({ prefs: await rpc("notify_prefs_get") });
      }
      if (body.action === "reminders") {
        const p = body.prefs;
        const ok =
          p && typeof p === "object" &&
          ["idle", "longRunning", "dayEnd", "dayEndEmail"].every((k) => typeof p[k] === "boolean") &&
          [p.workStart, p.workEnd].every((v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) &&
          Number.isInteger(p.idleMinutes) && Number.isInteger(p.longHours);
        if (!ok) throw new HttpError("Preferências inválidas.", 400);
        return json({ prefs: await rpc("reminders_save", { p_prefs: p }) });
      }
      if (body.action === "pushSubscribe") {
        const { endpoint, p256dh, auth } = body;
        let https = false;
        try {
          https = new URL(endpoint).protocol === "https:";
        } catch {}
        if (!https || endpoint.length > 1000 || typeof p256dh !== "string" || !B64.test(p256dh) || typeof auth !== "string" || !B64.test(auth))
          throw new HttpError("Inscrição de aviso inválida.", 400);
        await rpc("push_subscribe", { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_user_agent: String(request.headers.get("user-agent") || "").slice(0, 300) });
        return json({ ok: true }, 201);
      }
      if (body.action === "pushUnsubscribe") {
        if (body.endpoint !== undefined && body.endpoint !== null && typeof body.endpoint !== "string") throw new HttpError("Endereço inválido.", 400);
        await rpc("push_unsubscribe", { p_endpoint: body.endpoint ?? null });
        return json({ ok: true });
      }
      if (body.action === "pushTest") {
        if (!vapidConfigurado(env)) throw new HttpError("Avisos no navegador ainda não configurados (chaves VAPID na Vercel).", 503);
        const aparelhos = await rpc("push_mine");
        if (!aparelhos.length) throw new HttpError("Nenhum aparelho inscrito. Ative os avisos neste navegador primeiro.", 409);
        const res = await enviarParaAparelhos(aparelhos, { title: "Aviso de teste", body: "Tudo certo: os lembretes de tempo vão chegar aqui.", url: "/#/conta", tag: "teste" }, env, { fetchImpl, now });
        await rpc("push_results", { p_results: res.map(({ id, ok, gone }) => ({ id, ok, gone })) });
        return json({ sent: res.filter((x) => x.ok).length, total: res.length });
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
