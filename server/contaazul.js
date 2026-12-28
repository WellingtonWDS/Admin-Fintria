// Cliente do Conta Azul (API v2), só no servidor. Conta da própria Fintria (Fase 24).
// Variáveis na Vercel: CONTAAZUL_CLIENT_ID e CONTAAZUL_CLIENT_SECRET (aplicativo de produção no
// Portal do Desenvolvedor) e VAULT_KEY (o acesso fica cifrado no banco).
// O endereço de retorno é <origem>/api/contaazul e precisa estar cadastrado no aplicativo.
//
// O access_token vale 1 hora e o refresh_token muda a cada renovação (o anterior deixa de valer).
// Os dois ficam juntos, cifrados, em adm_private.contaazul_connection; a renovação só grava se a
// versão não mudou (quem renovou primeiro vence; os demais releem e usam o token novo).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpError } from "./http.js";
import { createVault } from "./vault.js";
import { parcelaDoCa } from "../assets/js/shared/contaazul.js";
import { somarDias } from "../assets/js/shared/tarefas.js";

const AUTH_URL = "https://login.contaazul.com/#/oauth/authorize";
const TOKEN_URL = "https://api-v2.contaazul.com/oauth/token";
const API = "https://api-v2.contaazul.com";
const ESCOPO = "openid profile aws.cognito.signin.user.admin";
const STATE_MS = 10 * 60 * 1000;
const AAD = "contaazul-connection";

// conexao = true: o acesso não vale mais (revogado ou vencido); é preciso conectar de novo.
export class ContaAzulError extends Error {
  constructor(message, { status = 0, conexao = false } = {}) {
    super(message);
    this.status = status;
    this.conexao = conexao;
  }
}

const b64 = (v) => Buffer.from(v).toString("base64url");
const textoDoErro = (corpo) => (typeof corpo?.error === "string" ? corpo.error : typeof corpo?.message === "string" ? corpo.message : "").slice(0, 200);

export function createContaAzul({ env, fetchImpl = fetch, now = Date.now }) {
  const clientId = typeof env.CONTAAZUL_CLIENT_ID === "string" ? env.CONTAAZUL_CLIENT_ID.trim() : "";
  const clientSecret = typeof env.CONTAAZUL_CLIENT_SECRET === "string" ? env.CONTAAZUL_CLIENT_SECRET.trim() : "";
  const configurado = !!clientId && !!clientSecret && typeof env.AUTH_SESSION_SECRET === "string" && env.AUTH_SESSION_SECRET.length >= 32;
  const vault = createVault(env);
  const assinar = (texto) => createHmac("sha256", `${env.AUTH_SESSION_SECRET}|contaazul-oauth`).update(texto).digest("base64url");

  function exigir() {
    if (!configurado) throw new HttpError("A conexão com o Conta Azul não está configurada (CONTAAZUL_CLIENT_ID e CONTAAZUL_CLIENT_SECRET na Vercel).", 503);
  }

  async function pedir(url, init, rotulo) {
    let r;
    try {
      r = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(10000), ...init });
    } catch {
      throw new ContaAzulError(`O Conta Azul não respondeu (${rotulo}). Tente de novo.`);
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
    exigir();
    const { r, corpo } = await pedir(
      TOKEN_URL,
      {
        method: "POST",
        headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams(params).toString(),
      },
      rotulo,
    );
    if (r.ok && corpo?.access_token && corpo?.refresh_token)
      return { access: corpo.access_token, refresh: corpo.refresh_token, exp: now() + (Number(corpo.expires_in) || 3600) * 1000 };
    if (corpo?.error === "invalid_grant") throw new ContaAzulError("O acesso ao Conta Azul expirou ou foi revogado. Conecte de novo.", { status: r.status, conexao: true });
    if (corpo?.error === "invalid_client") throw new ContaAzulError("O Conta Azul recusou as credenciais do sistema (CONTAAZUL_CLIENT_ID/SECRET).", { status: r.status });
    throw new ContaAzulError(`O Conta Azul recusou a solicitação (${rotulo}).`, { status: r.status });
  }

  const cifrar = (t) => vault.cifrar(JSON.stringify(t), AAD);

  return {
    configurado,
    cofre: vault.configurado,
    urlAutorizacao(session, retorno) {
      exigir();
      const corpo = b64(JSON.stringify({ u: session.userId, s: session.sessionId, n: randomBytes(12).toString("base64url"), e: now() + STATE_MS }));
      const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: retorno, state: `${corpo}.${assinar(corpo)}`, scope: ESCOPO });
      return `${AUTH_URL}?${q}`;
    },
    // Assinatura, validade e mesma sessão de quem pediu a conexão.
    conferirState(state, session) {
      if (typeof state !== "string" || state.length > 600 || !session) return false;
      const [corpo, assinatura] = state.split(".");
      if (!corpo || !assinatura) return false;
      const esperado = Buffer.from(assinar(corpo));
      const recebido = Buffer.from(assinatura);
      if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return false;
      try {
        const v = JSON.parse(Buffer.from(corpo, "base64url").toString("utf8"));
        return v.u === session.userId && v.s === session.sessionId && v.e > now();
      } catch {
        return false;
      }
    },
    // Código de autorização → acesso cifrado, pronto para gravar.
    async conectar(code, retorno) {
      return cifrar(await token({ grant_type: "authorization_code", code, redirect_uri: retorno }, "autorização"));
    },
    // Token de acesso válido; renova (e grava) quando falta menos de 1 minuto. rpc: ator ou integração.
    async acesso(rpc) {
      for (let tentativa = 0; tentativa < 2; tentativa++) {
        const k = await rpc("ca_token");
        if (!k?.cipher) throw new ContaAzulError("O Conta Azul não está conectado.", { conexao: true });
        const t = JSON.parse(vault.decifrar(k.cipher, AAD));
        if (t.exp > now() + 60000) return t.access;
        let novo;
        try {
          novo = await token({ grant_type: "refresh_token", refresh_token: t.refresh }, "renovação");
        } catch (e) {
          // Outro pedido pode ter renovado agora há pouco (o token antigo deixou de valer): relê.
          if (e.conexao && tentativa === 0) continue;
          throw e;
        }
        if (await rpc("ca_token_put", { p_version: k.version, p_cipher: cifrar(novo) })) return novo.access;
      }
      throw new ContaAzulError("Não foi possível renovar o acesso ao Conta Azul. Tente de novo.");
    },
    // Chamada à API: GET com query, ou POST com corpo JSON.
    async api(acesso, metodo, caminho, { query, body } = {}) {
      const url = `${API}${caminho}${query ? `?${new URLSearchParams(query)}` : ""}`;
      const { r, corpo } = await pedir(
        url,
        { method: metodo, headers: { Authorization: `Bearer ${acesso}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined },
        caminho,
      );
      if (r.ok) return corpo;
      if (r.status === 401) throw new ContaAzulError("O Conta Azul recusou o acesso. Conecte de novo.", { status: 401, conexao: true });
      if (r.status === 429) throw new ContaAzulError("Muitas chamadas ao Conta Azul agora. Aguarde um minuto e tente de novo.", { status: 429 });
      const msg = textoDoErro(corpo);
      throw new ContaAzulError(`O Conta Azul recusou: ${msg || `erro ${r.status}`}.`, { status: r.status });
    },
  };
}

// Contas a receber de 180 dias atrás até 45 dias à frente → cópia no banco. rpc: ator ou integração.
export async function sincronizar(ca, rpc, hoje) {
  try {
    const acesso = await ca.acesso(rpc);
    const itens = [];
    // shortcut: até 20 páginas de 100 (2.000 parcelas na janela); suficiente para a carteira da Fintria.
    for (let pagina = 1; pagina <= 20; pagina++) {
      const r = await ca.api(acesso, "GET", "/v1/financeiro/contas-a-receber", {
        query: { pagina, tamanho_pagina: 100, data_vencimento_de: somarDias(hoje, -180), data_vencimento_ate: somarDias(hoje, 45) },
      });
      const lote = Array.isArray(r?.itens) ? r.itens : [];
      itens.push(...lote.map(parcelaDoCa).filter((x) => x.id));
      if (lote.length < 100) break;
    }
    await rpc("ca_sync_save", { p_items: itens, p_error: null });
    return { ok: true, items: itens.length };
  } catch (e) {
    const msg = e instanceof ContaAzulError ? e.message : "Falha ao sincronizar com o Conta Azul.";
    await rpc("ca_sync_save", { p_items: null, p_error: msg }).catch(() => {});
    return { ok: false, error: msg };
  }
}
