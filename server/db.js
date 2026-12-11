// Cliente do PostgREST (api.fintria.com.br/admin). Cada chamada leva um JWT de 60 s:
// - gateway: usado só no login (consulta do hash, limite de tentativas, abertura da sessão);
// - ator: usuário logado, com o id da sessão, que o banco confere em toda requisição;
// - integração: o n8n (avisos, resumo diário e caixa de recebimento).
// O navegador nunca vê a URL do banco nem a chave de assinatura.
import { signJwt } from "./jwt.js";
import { HttpError } from "./http.js";

export const JWT_ISSUER = "fintria-admin-api";
export const JWT_AUDIENCE = "fintria-admin-postgrest";

function endpoint(value, allowLocal) {
  let u;
  try {
    u = new URL(value);
  } catch {
    throw new HttpError("Banco de dados não configurado.", 503);
  }
  const local = allowLocal === "true" && u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (u.username || u.password || u.search || u.hash || !(u.protocol === "https:" || local))
    throw new HttpError("Endereço do banco de dados inválido.", 503);
  return u.href.replace(/\/$/, "");
}

const MESSAGES = {
  401: "Sessão expirada. Entre novamente.",
  403: "Você não tem permissão para isso.",
  404: "Não encontrado.",
  409: "Conflito ao salvar. Recarregue e tente de novo.",
  429: "Muitas tentativas. Aguarde e tente de novo.",
};

export function createDb(env, { fetchImpl = fetch, now = Date.now } = {}) {
  if (typeof env.DB_JWT_SECRET !== "string" || env.DB_JWT_SECRET.length < 32)
    throw new HttpError("Banco de dados não configurado.", 503);
  if (env.DB_JWT_SECRET === env.AUTH_SESSION_SECRET)
    throw new HttpError("Chaves de autenticação inválidas.", 503);
  const base = endpoint(env.DB_API_URL, env.DB_ALLOW_LOCAL_HTTP);

  async function call(name, claims, args = {}) {
    const iat = Math.floor(now() / 1000);
    const token = await signJwt({ iss: JWT_ISSUER, aud: JWT_AUDIENCE, iat, exp: iat + 60, ...claims }, env.DB_JWT_SECRET);
    let response;
    try {
      response = await fetchImpl(`${base}/rpc/${name}`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
          "Content-Profile": "adm_api",
          "Accept-Profile": "adm_api",
        },
        body: JSON.stringify(args),
      });
    } catch {
      throw new HttpError("Banco de dados indisponível.", 503);
    }
    if (response.ok) return response.status === 204 ? null : response.json();
    let body = null;
    try {
      body = await response.json();
    } catch {}
    // Mensagens das funções do banco (SQLSTATE PTxxx) são escritas para o usuário.
    const own = typeof body?.code === "string" && /^PT\d{3}$/.test(body.code) && typeof body.message === "string";
    if (MESSAGES[response.status] || (own && response.status === 400))
      throw new HttpError(own ? body.message : MESSAGES[response.status], response.status);
    throw new HttpError("Banco de dados indisponível.", 503);
  }

  return {
    gateway: (name, args, subject = "login") =>
      call(name, { role: "adm_identity_gateway", purpose: "identity", sub: subject }, args),
    // n8n e envio de avisos: só alcança as funções int_* do banco.
    integration: (name, args) => call(name, { role: "adm_identity_gateway", purpose: "integration", sub: "n8n" }, args),
    actor: (session) => (name, args) =>
      call(
        name,
        {
          role: "adm_authenticated",
          sub: session.userId,
          sid: session.sessionId,
          // Nunca além da validade da própria sessão.
          exp: Math.min(Math.floor(session.exp / 1000), Math.floor(now() / 1000) + 60),
        },
        args,
      ),
  };
}
