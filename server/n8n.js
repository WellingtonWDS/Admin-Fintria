// Integração com o n8n: assinatura das mensagens e envio dos avisos da fila.
// Variáveis na Vercel:
//   N8N_SECRET        chave compartilhada com o n8n (gerar com `openssl rand -hex 32`)
//   N8N_WEBHOOK_URL   webhook do n8n que recebe os avisos (https)
//   INBOX_ADDRESS     endereço da caixa de recebimento (ex.: docs@fintria.com.br)
//
// Assinatura (nos dois sentidos): cabeçalho X-Fintria-Signature: t=<segundos>,v1=<hex>, em que
// v1 = HMAC-SHA256(N8N_SECRET, "<t>.<corpo exato>"). Vale por 5 minutos.
import { createHmac, timingSafeEqual } from "node:crypto";
import { createDb } from "./db.js";

export const CABECALHO = "x-fintria-signature";
export const TOLERANCIA_S = 300;

export const n8nConfigurado = (env) => typeof env.N8N_SECRET === "string" && env.N8N_SECRET.length >= 32;

export function assinar(segredo, corpo, t) {
  return `t=${t},v1=${createHmac("sha256", segredo).update(`${t}.${corpo}`).digest("hex")}`;
}

// Confere a assinatura de uma mensagem recebida. Devolve true ou false.
export function conferirAssinatura(segredo, cabecalho, corpo, agoraMs) {
  if (typeof cabecalho !== "string" || cabecalho.length > 300) return false;
  const partes = Object.fromEntries(cabecalho.split(",").map((p) => p.trim().split("=", 2)));
  const t = Number(partes.t);
  if (!Number.isSafeInteger(t) || Math.abs(agoraMs / 1000 - t) > TOLERANCIA_S) return false;
  if (typeof partes.v1 !== "string" || !/^[0-9a-f]{64}$/.test(partes.v1)) return false;
  const esperado = Buffer.from(createHmac("sha256", segredo).update(`${t}.${corpo}`).digest("hex"));
  return timingSafeEqual(esperado, Buffer.from(partes.v1));
}

// Por que a assinatura foi recusada (para a mensagem de erro): "ausente", "vencida" (relógio do
// n8n diferente do servidor) ou "chave" (a credencial Crypto do n8n não é o N8N_SECRET).
// A chave pode ter vindo da Vercel com espaço ou quebra de linha colados: aceita também sem eles.
export function motivoRecusa(segredo, cabecalho, corpos, agoraMs) {
  const chaves = [...new Set([segredo, String(segredo ?? "").trim()])];
  if (typeof cabecalho !== "string" || !/^t=\d+,\s*v1=[0-9a-f]{64}$/.test(cabecalho.trim())) return { motivo: "ausente" };
  const t = Number(cabecalho.trim().slice(2).split(",")[0]);
  const diferenca = Math.round(agoraMs / 1000 - t);
  if (Math.abs(diferenca) > TOLERANCIA_S) return { motivo: "vencida", diferenca };
  return chaves.some((k) => corpos.some((c) => conferirAssinatura(k, cabecalho, c, agoraMs))) ? null : { motivo: "chave" };
}

// Endereço de recebimento de uma empresa: docs@fintria.com.br + chave → docs+chave@fintria.com.br.
export function enderecoRecebimento(env, chave) {
  const base = typeof env.INBOX_ADDRESS === "string" ? env.INBOX_ADDRESS.trim().toLowerCase() : "";
  const m = base.match(/^([^@\s+]+)@([^@\s]+\.[^@\s]+)$/);
  return m && chave ? `${m[1]}+${chave}@${m[2]}` : null;
}

// O e-mail foi mandado para a caixa de recebimento (INBOX_ADDRESS ou INBOX_ADDRESS com +chave)?
// Fora dela, o banco só aceita e-mail de remetente de cliente (contato, contador ou domínio de um
// contato): newsletters e os próprios avisos do sistema ficam de fora (sem laço aviso → e-mail → aviso).
export function destinoNaCaixa(env, destinatarios) {
  const base = typeof env.INBOX_ADDRESS === "string" ? env.INBOX_ADDRESS.trim().toLowerCase() : "";
  const m = base.match(/^([^@\s+]+)@([^@\s]+\.[^@\s]+)$/);
  if (!m) return { naCaixa: false, chave: null };
  const texto = (Array.isArray(destinatarios) ? destinatarios.join(",") : String(destinatarios ?? "")).toLowerCase();
  let naCaixa = false;
  let chave = null;
  for (const [end] of texto.matchAll(/[^\s<>"',;:]+@[^\s<>"',;]+/g)) {
    if (end === base) naCaixa = true;
    const k = end.startsWith(m[1] + "+") && end.endsWith("@" + m[2]) ? end.slice(m[1].length + 1, -(m[2].length + 1)) : null;
    if (k && /^[a-z0-9][a-z0-9-]{0,39}$/.test(k)) {
      naCaixa = true;
      chave ??= k;
    }
  }
  return { naCaixa, chave };
}

// Endereço do webhook: https; http só para 127.0.0.1 nos testes locais.
function webhookN8n(env) {
  const url = typeof env.N8N_WEBHOOK_URL === "string" ? env.N8N_WEBHOOK_URL.trim() : "";
  const local = env.DB_ALLOW_LOCAL_HTTP === "true" && /^http:\/\/127\.0\.0\.1[:/]/.test(url);
  return n8nConfigurado(env) && (/^https:\/\//.test(url) || local) ? url : null;
}
export const webhookConfigurado = (env) => !!webhookN8n(env);

// Mensagem direta ao cliente (código de confirmação, link da proposta ou do contrato): não passa
// pela fila. Devolve true se o n8n respondeu 2xx.
export async function mensagemN8n({ env, fetchImpl = fetch, now = Date.now }, { type, recipient, data, link }) {
  const url = webhookN8n(env);
  if (!url) return false;
  const corpo = JSON.stringify({ id: `${type}:${now()}`, type, createdAt: new Date(now()).toISOString(), recipient, data, link });
  try {
    const r = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(env.N8N_SECRET, corpo, Math.floor(now() / 1000)), "X-Fintria-Event": type },
      body: corpo,
    });
    return r.ok;
  } catch {
    return false;
  }
}

// Link de cada aviso da fila.
function linkDoAviso(origem, a) {
  if (a.type.startsWith("proposta.")) return `${origem}/#/m/propostas/${a.data.proposalId}`;
  if (a.type.startsWith("contrato.")) return `${origem}/#/m/contratos/${a.data.contractId}`;
  if (a.type.startsWith("crm.")) return `${origem}/#/m/crm/${a.data.leadId}`;
  if (a.type === "relatorio.mensal") return `${origem}/#/m/tarefas/relatorio-cliente`;
  const aba = { "comunicacao.recebida": "/comunicacoes", "implantacao.pendente": "/implantacao", "checklist.atribuido": "/checklist", "handoff.enviada": "/implantacao" }[a.type] || "";
  return a.data?.companyId
    ? `${origem}/#/m/tarefas/empresa/${a.data.companyId}${aba}`
    : `${origem}/#/m/tarefas/comunicacoes`;
}

// Envia ao n8n os avisos da fila (até `limite`). Nunca lança erro: o que falhar volta para a
// fila e é tentado de novo no próximo envio.
export async function enviarAvisos({ env, fetchImpl = fetch, now = Date.now }, limite = 20) {
  const url = webhookN8n(env);
  if (!url) return { enviados: 0, falhas: 0, configurado: false };
  const int = createDb(env, { fetchImpl, now }).integration;
  let avisos;
  try {
    avisos = await int("int_outbox_take", { p_limit: limite });
  } catch {
    return { enviados: 0, falhas: 0, configurado: true };
  }
  const origem = (env.APP_ORIGIN || "").replace(/\/$/, "");
  const ok = [];
  const falhas = [];
  await Promise.all(
    avisos.map(async (a) => {
      const corpo = JSON.stringify({ ...a, link: linkDoAviso(origem, a) });
      try {
        const r = await fetchImpl(url, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(5000),
          headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(env.N8N_SECRET, corpo, Math.floor(now() / 1000)), "X-Fintria-Event": a.type },
          body: corpo,
        });
        if (r.ok) ok.push(a.id);
        else falhas.push([a.id, `O n8n respondeu ${r.status}.`]);
      } catch {
        falhas.push([a.id, "O n8n não respondeu."]);
      }
    }),
  );
  if (ok.length) await int("int_outbox_done", { p_ids: ok, p_ok: true, p_error: "" }).catch(() => {});
  for (const [id, erro] of falhas) await int("int_outbox_done", { p_ids: [id], p_ok: false, p_error: erro }).catch(() => {});
  return { enviados: ok.length, falhas: falhas.length, configurado: true };
}
