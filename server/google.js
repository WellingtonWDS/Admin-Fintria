// Cliente do Google (OAuth 2.0 e API do Google Agenda), só no servidor.
// Variáveis na Vercel: GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET (projeto no Google Cloud).
// O endereço de retorno é <APP_ORIGIN>/api/google e precisa estar cadastrado no Google.
//
// O "state" do OAuth é assinado com AUTH_SESSION_SECRET e preso à sessão de quem pediu a
// conexão (vale 10 min). O PKCE (code_verifier) sai do mesmo segredo e do nonce do state:
// não precisa ser guardado.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpError } from "./http.js";

export const ESCOPO_AGENDA = "https://www.googleapis.com/auth/calendar.events";
const ESCOPOS = ["openid", "email", ESCOPO_AGENDA];
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/calendar/v3";
const STATE_MS = 10 * 60 * 1000;

// Erro do Google com indicação de que a conexão da pessoa não vale mais (reconectar).
export class GoogleError extends Error {
  constructor(message, { status = 0, conexao = false } = {}) {
    super(message);
    this.status = status;
    this.conexao = conexao;
  }
}

const b64 = (v) => Buffer.from(v).toString("base64url");
// 401, ou 403 que não seja limite de uso: a conexão da pessoa não vale mais.
const recusouConexao = (r, corpo) =>
  r.status === 401 || (r.status === 403 && !/rate|quota|limit/i.test(JSON.stringify(corpo?.error?.errors || corpo?.error || "")));

export function createGoogle({ env, fetchImpl = fetch, now = Date.now }) {
  const clientId = typeof env.GOOGLE_CLIENT_ID === "string" ? env.GOOGLE_CLIENT_ID.trim() : "";
  const clientSecret = typeof env.GOOGLE_CLIENT_SECRET === "string" ? env.GOOGLE_CLIENT_SECRET.trim() : "";
  const configurado = !!clientId && !!clientSecret && typeof env.AUTH_SESSION_SECRET === "string" && env.AUTH_SESSION_SECRET.length >= 32;
  const assinar = (texto) => createHmac("sha256", `${env.AUTH_SESSION_SECRET}|google-oauth`).update(texto).digest("base64url");
  const verificador = (nonce) => assinar(`pkce|${nonce}`) + assinar(`pkce2|${nonce}`); // 86 caracteres

  function exigir() {
    if (!configurado) throw new HttpError("A conexão com o Google Agenda não está configurada (GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET na Vercel).", 503);
  }

  async function chamar(url, init, rotulo) {
    let r;
    try {
      r = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(8000), ...init });
    } catch {
      throw new GoogleError(`O Google não respondeu (${rotulo}). Tente de novo.`);
    }
    let corpo = null;
    if (r.status !== 204) {
      try {
        corpo = await r.json();
      } catch {}
    }
    return { r, corpo };
  }

  async function token(params, rotulo) {
    const { r, corpo } = await chamar(
      TOKEN_URL,
      { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: new URLSearchParams(params).toString() },
      rotulo,
    );
    if (r.ok && corpo?.access_token) return corpo;
    if (corpo?.error === "invalid_grant")
      throw new GoogleError("A conexão com o Google Agenda expirou ou foi removida. Conecte de novo.", { status: r.status, conexao: true });
    if (corpo?.error === "invalid_client" || corpo?.error === "unauthorized_client")
      throw new GoogleError("O Google recusou as credenciais do sistema (GOOGLE_CLIENT_ID/SECRET).", { status: r.status });
    throw new GoogleError(`O Google recusou a solicitação (${rotulo}).`, { status: r.status });
  }

  // Token de acesso em memória (instância aquecida da Vercel), por pessoa e token de renovação.
  const cache = new Map();

  return {
    configurado,

    // Endereço do Google para a pessoa autorizar o acesso.
    urlAutorizacao(session, retorno) {
      exigir();
      const nonce = randomBytes(16).toString("base64url");
      const corpo = b64(JSON.stringify({ u: session.userId, s: session.sessionId, n: nonce, e: now() + STATE_MS }));
      const state = `${corpo}.${assinar(corpo)}`;
      const q = new URLSearchParams({
        client_id: clientId,
        redirect_uri: retorno,
        response_type: "code",
        scope: ESCOPOS.join(" "),
        access_type: "offline",
        prompt: "consent",
        include_granted_scopes: "true",
        state,
        code_challenge: createHash("sha256").update(verificador(nonce)).digest("base64url"),
        code_challenge_method: "S256",
      });
      return `${AUTH_URL}?${q}`;
    },

    // Confere o state do retorno: assinatura, validade e mesma sessão. Devolve o nonce.
    conferirState(state, session) {
      if (typeof state !== "string" || state.length > 600) return null;
      const [corpo, assinatura] = state.split(".");
      if (!corpo || !assinatura) return null;
      const esperado = Buffer.from(assinar(corpo));
      const recebido = Buffer.from(assinatura);
      if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return null;
      try {
        const v = JSON.parse(Buffer.from(corpo, "base64url").toString("utf8"));
        if (!session || v.u !== session.userId || v.s !== session.sessionId || !(v.e > now()) || typeof v.n !== "string") return null;
        return v.n;
      } catch {
        return null;
      }
    },

    // Troca o código pelo token de renovação e o e-mail da conta Google.
    async trocarCodigo(code, nonce, retorno) {
      exigir();
      const t = await token(
        { code, client_id: clientId, client_secret: clientSecret, redirect_uri: retorno, grant_type: "authorization_code", code_verifier: verificador(nonce) },
        "autorização",
      );
      const escopos = String(t.scope || "").split(/\s+/);
      if (!escopos.includes(ESCOPO_AGENDA)) throw new GoogleError("escopo");
      if (!t.refresh_token) throw new GoogleError("O Google não enviou o acesso permanente. Tente conectar de novo.");
      // O id_token veio direto do Google por HTTPS: basta ler o e-mail.
      let email = "";
      try {
        email = JSON.parse(Buffer.from(String(t.id_token).split(".")[1], "base64url").toString("utf8")).email || "";
      } catch {}
      return { refreshToken: t.refresh_token, accessToken: t.access_token, expiresIn: t.expires_in, email: String(email).slice(0, 254) || "conta Google" };
    },

    async acesso(userId, refreshToken) {
      exigir();
      const chave = `${userId}|${createHash("sha256").update(refreshToken).digest("base64url")}`;
      const c = cache.get(chave);
      if (c && c.exp > now() + 60000) return c.token;
      const t = await token({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }, "renovação");
      if (cache.size > 200) cache.clear();
      cache.set(chave, { token: t.access_token, exp: now() + (Number(t.expires_in) || 3600) * 1000 });
      return t.access_token;
    },

    esquecer(userId) {
      for (const k of cache.keys()) if (k.startsWith(`${userId}|`)) cache.delete(k);
    },

    async revogar(refreshToken) {
      try {
        await chamar(REVOKE_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: refreshToken }).toString() }, "revogação");
      } catch {}
    },

    // Eventos do Google entre duas datas (horário de Brasília), até 500.
    async listar(acesso, calendario, de, ate) {
      const itens = [];
      let pagina = "";
      for (let i = 0; i < 2; i++) {
        const q = new URLSearchParams({
          timeMin: `${de}T00:00:00-03:00`,
          timeMax: `${ate}T23:59:59-03:00`,
          singleEvents: "true",
          orderBy: "startTime",
          maxResults: "250",
          fields: "items(id,status,summary,location,start,end,htmlLink,extendedProperties),nextPageToken",
        });
        if (pagina) q.set("pageToken", pagina);
        const { r, corpo } = await chamar(`${API}/calendars/${encodeURIComponent(calendario)}/events?${q}`, { headers: { Authorization: `Bearer ${acesso}`, Accept: "application/json" } }, "leitura da agenda");
        if (recusouConexao(r, corpo))
          throw new GoogleError("O Google recusou o acesso à agenda. Conecte de novo.", { status: r.status, conexao: true });
        if (!r.ok) throw new GoogleError("Não foi possível ler o Google Agenda agora.", { status: r.status });
        itens.push(...(Array.isArray(corpo?.items) ? corpo.items : []));
        pagina = corpo?.nextPageToken || "";
        if (!pagina) break;
      }
      return itens;
    },

    // Cria ou atualiza o evento (se sumiu do Google, cria de novo). Devolve o id no Google.
    async gravar(acesso, calendario, googleId, corpo) {
      const base = `${API}/calendars/${encodeURIComponent(calendario)}/events`;
      const headers = { Authorization: `Bearer ${acesso}`, "Content-Type": "application/json", Accept: "application/json" };
      if (googleId) {
        const { r, corpo: resp } = await chamar(`${base}/${encodeURIComponent(googleId)}`, { method: "PUT", headers, body: JSON.stringify(corpo) }, "envio");
        if (r.ok && resp?.id) return resp.id;
        if (recusouConexao(r, resp)) throw new GoogleError("O Google recusou o acesso à agenda. Conecte de novo.", { status: r.status, conexao: true });
        if (r.status !== 404 && r.status !== 410) throw new GoogleError("O Google não aceitou o compromisso.", { status: r.status });
      }
      const { r, corpo: resp } = await chamar(base, { method: "POST", headers, body: JSON.stringify(corpo) }, "envio");
      if (r.ok && resp?.id) return resp.id;
      if (recusouConexao(r, resp)) throw new GoogleError("O Google recusou o acesso à agenda. Conecte de novo.", { status: r.status, conexao: true });
      throw new GoogleError("O Google não aceitou o compromisso.", { status: r.status });
    },

    async apagar(acesso, calendario, googleId) {
      const { r, corpo } = await chamar(
        `${API}/calendars/${encodeURIComponent(calendario)}/events/${encodeURIComponent(googleId)}`,
        { method: "DELETE", headers: { Authorization: `Bearer ${acesso}` } },
        "exclusão",
      );
      if (r.ok || r.status === 404 || r.status === 410) return;
      if (recusouConexao(r, corpo)) throw new GoogleError("O Google recusou o acesso à agenda. Conecte de novo.", { status: r.status, conexao: true });
      throw new GoogleError("O Google não apagou o compromisso.", { status: r.status });
    },
  };
}
