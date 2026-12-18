// /api/device — acesso do aplicativo de tempo da área de trabalho (Fase 14).
// O aplicativo entra uma vez com e-mail e senha (e o código, se a pessoa tiver a verificação em
// duas etapas) e recebe a chave do aparelho, que guarda no cofre do sistema operacional. Com ela
// pede tokens curtos (12 h) para chamar /api/time e /api/tasks com "Authorization: Bearer".
// A chave é revogada em Minha conta, ao sair do aplicativo, ao trocar a senha ou se a pessoa for
// desativada. O banco guarda só o SHA-256 da chave.
//
// POST {action:"login", email, password, name, platform?, version?}
//        → {deviceToken, accessToken, expiresAt, device} ou {mfa: true, ticket}
//      {action:"mfa", ticket, code, name, platform?, version?}   → o mesmo, depois do código
//      {action:"refresh", deviceToken, version?}                 → {accessToken, expiresAt}
//      {action:"logout"}                       (Bearer)            desconecta este aparelho
// GET  ?view=me                                (Bearer)            pessoa, módulos e aparelho
//      ?view=notices                           (Bearer)            lembretes de tempo pendentes
//
// Sem exigência de origem: o aplicativo não é uma página do sistema. Outro site não lê as
// respostas (a API não libera CORS) e não consegue enviar o cabeçalho Authorization.
import { createDb } from "./db.js";
import { createIdentity } from "./identity.js";
import { HttpError, allow, errorResponse, json } from "./http.js";
import { mensagemLembrete } from "./lembretes.js";
import { SESSION_MS, configured, issueBearer, readBearer } from "./session.js";

const PREFIXO = "fad_";
const CHAVE = /^fad_[A-Za-z0-9_-]{43}$/;
const texto = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) : "");

function novaChave() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return PREFIXO + btoa(String.fromCharCode(...b)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
async function sha256(valor) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(valor));
  return Array.from(new Uint8Array(d), (v) => v.toString(16).padStart(2, "0")).join("");
}

async function lerCorpo(request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new HttpError("Formato inválido.", 415);
  const raw = await request.text();
  if (raw.length > 2048) throw new HttpError("Requisição muito grande.", 413);
  try {
    const body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError("Requisição inválida.", 400);
  }
}

export function createDeviceHandler({ env, fetchImpl = fetch, now = Date.now }) {
  const token = async (s) => ({ accessToken: await issueBearer(env, s, now()), expiresAt: Math.min(s.expiresAt, now() + SESSION_MS) });
  const sessaoDe = (s) => ({ userId: s.userId, sessionId: s.sessionId, exp: Math.min(s.expiresAt, now() + SESSION_MS) });

  // Sessão recém-aberta (login): registra o aparelho e entrega a chave, uma vez só.
  async function registrar(s, body) {
    const chave = novaChave();
    const rpc = createDb(env, { fetchImpl, now }).actor(sessaoDe(s));
    let device;
    try {
      device = await rpc("device_register", {
        p_name: texto(body.name, 80) || "Computador",
        p_platform: texto(body.platform, 40),
        p_version: texto(body.version, 40),
        p_token_hash: await sha256(chave),
      });
    } catch (e) {
      // Não deixa a sessão do login aberta à toa.
      await rpc("revoke_session").catch(() => {});
      throw e;
    }
    return { deviceToken: chave, ...(await token(s)), device };
  }

  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      if (!configured(env)) throw new HttpError("Acesso indisponível: configure AUTH_SESSION_SECRET.", 503);

      if (request.method === "POST") {
        const body = await lerCorpo(request);
        if (body.action === "login" || body.action === "mfa") {
          const identity = createIdentity(env, { fetchImpl, now });
          const s = body.action === "mfa" ? await identity.loginMfa(body.ticket, body.code, { guardarAparelho: false }) : await identity.login(body.email, body.password);
          if (s.mfa) return json({ mfa: true, ticket: s.ticket });
          return json(await registrar(s, body));
        }
        if (body.action === "refresh") {
          if (typeof body.deviceToken !== "string" || !CHAVE.test(body.deviceToken)) throw new HttpError("Aparelho desconectado. Entre de novo.", 401);
          const s = await createDb(env, { fetchImpl, now }).gateway(
            "device_open_session",
            { p_token_hash: await sha256(body.deviceToken), p_expires_at: new Date(now() + SESSION_MS).toISOString(), p_version: texto(body.version, 40) || null },
            "device",
          );
          return json(await token(s));
        }
        if (body.action === "logout") {
          const session = await readBearer(request, env, now());
          if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
          await createDb(env, { fetchImpl, now }).actor(session)("device_revoke", { p_id: null });
          return json({ ok: true });
        }
        throw new HttpError("Ação inválida.", 400);
      }

      const session = await readBearer(request, env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);
      const view = new URL(request.url).searchParams.get("view") || "me";
      if (view === "me") {
        const [user, devices] = await Promise.all([rpc("get_identity"), rpc("device_list")]);
        return json({ user, device: devices.find((d) => d.current) || null, serverNow: now() });
      }
      if (view === "notices") {
        const itens = await rpc("device_notices_take");
        return json({ notices: itens.map((i) => mensagemLembrete(i)) });
      }
      throw new HttpError("Consulta inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
