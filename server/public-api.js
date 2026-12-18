// /api/public — páginas do cliente (sem login). Cada chamada traz o código secreto do link.
// POST {action:"proposal", token}                                  proposta (conta a visita)
//      {action:"decide", token, accept, planId?, name, email, reason?}  aceita um plano ou recusa
//      {action:"contract", token}                                  contrato para leitura e aceite
//      {action:"code", token}                                      manda o código de confirmação por e-mail
//      {action:"sign", token, code, name, cpf, hash, agree}        aceite eletrônico
//      {action:"report", token}                                    relatório mensal ao cliente (conta a visita)
import { createHash, randomInt } from "node:crypto";
import { enviarCopiaAssinada } from "./contract-copy.js";
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { enviarAvisos, mensagemN8n, webhookConfigurado } from "./n8n.js";
import { origemDe } from "./proposals-api.js";
import { empresaDoContrato, mascararEmail } from "../assets/js/shared/contratos.js";
import { cpfValido, validarEmpresa } from "../assets/js/shared/empresas.js";
import { emailValido, texto } from "../assets/js/shared/propostas.js";

const TOKEN = /^[A-Za-z0-9_-]{40,64}$/;
const hashDoCodigo = (token, codigo) => createHash("sha256").update(`${token}:${codigo}`).digest("hex");

function ipDe(request) {
  const real = request.headers.get("x-real-ip");
  const fwd = request.headers.get("x-forwarded-for")?.split(",")[0];
  return String(real || fwd || "").trim().slice(0, 64) || "desconhecido";
}
const navegadorDe = (request) => String(request.headers.get("user-agent") || "").slice(0, 300);
function campo(fn) {
  try {
    return fn();
  } catch (e) {
    throw new HttpError(e.message, 400);
  }
}

// Trilha do contrato (visualização, código enviado). Falha aqui não atrapalha o cliente.
async function registrar(int, token, kind, request, details = {}) {
  try {
    await int("pub_contract_log", { p_token: token, p_kind: kind, p_ip: ipDe(request), p_user_agent: navegadorDe(request), p_details: details });
  } catch {
    // segue sem registrar
  }
}

export function createPublicHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["POST"]);
      const body = await readWrite(request, 8192);
      if (typeof body.token !== "string" || !TOKEN.test(body.token)) throw new HttpError("Link inválido. Confira se ele foi copiado inteiro.", 400);
      const int = createDb(env, { fetchImpl, now }).integration;
      const deps = { env, fetchImpl, now };

      if (body.action === "proposal") return json({ proposal: await int("pub_proposal", { p_token: body.token, p_view: true }) });

      if (body.action === "decide") {
        const aceita = body.accept === true;
        const nome = campo(() => texto(body.name, 160, "Seu nome", { obrigatorio: true }));
        const email = campo(() => emailValido(body.email, "Seu e-mail", aceita));
        const motivo = campo(() => texto(body.reason, 1000, "Motivo", { linhas: true }));
        const r = await int("pub_proposal_decide", {
          p_token: body.token,
          p_accept: aceita,
          p_plan: aceita ? String(body.planId ?? "") : null,
          p_name: nome,
          p_email: email,
          p_reason: motivo,
          p_ip: ipDe(request),
          p_user_agent: navegadorDe(request),
        });
        await enviarAvisos(deps, 10);
        return json(r);
      }

      if (body.action === "report") return json({ report: await int("pub_client_report", { p_token: body.token, p_view: true }) });

      if (body.action === "contract") {
        const c = await int("pub_contract", { p_token: body.token, p_view: true });
        await registrar(int, body.token, "visualizado", request);
        const { id, companyId, ...resto } = c;
        return json({
          contract: {
            ...resto,
            signer: { name: c.signer.name, email: mascararEmail(c.signer.email) },
            signature: c.signature ? { ...c.signature, email: mascararEmail(c.signature.email), cpf: `***.${c.signature.cpf.slice(3, 6)}.${c.signature.cpf.slice(6, 9)}-**` } : null,
          },
          codeReady: webhookConfigurado(env),
        });
      }

      if (body.action === "code") {
        if (!webhookConfigurado(env)) throw new HttpError("O envio do código por e-mail não está disponível agora. Fale com a Fintria.", 503);
        const codigo = String(randomInt(0, 1000000)).padStart(6, "0");
        const r = await int("pub_contract_code", { p_token: body.token, p_code_hash: hashDoCodigo(body.token, codigo) });
        const ok = await mensagemN8n(deps, {
          type: "cliente.codigo",
          recipient: { name: r.signer.name, email: r.signer.email },
          data: { code: codigo, number: r.number, client: r.client, contractor: r.contractor, validMinutes: 30 },
          link: null,
        });
        if (!ok) throw new HttpError("Não foi possível enviar o código agora. Tente de novo em instantes.", 503);
        await registrar(int, body.token, "codigo_enviado", request, { para: r.signer.email });
        return json({ sentTo: mascararEmail(r.signer.email) });
      }

      if (body.action === "sign") {
        if (body.agree !== true) throw new HttpError("Marque que leu e concorda com o contrato.", 400);
        const nome = campo(() => texto(body.name, 160, "Seu nome completo", { obrigatorio: true }));
        const cpf = String(body.cpf ?? "").replace(/\D/g, "");
        if (!cpfValido(cpf)) throw new HttpError("CPF inválido. Confira os números.", 400);
        const codigo = String(body.code ?? "").replace(/\D/g, "");
        if (codigo.length !== 6) throw new HttpError("Informe o código de 6 números enviado por e-mail.", 400);
        if (typeof body.hash !== "string" || !/^[0-9a-f]{64}$/.test(body.hash)) throw new HttpError("Recarregue a página e tente de novo.", 400);
        const c = await int("pub_contract", { p_token: body.token, p_view: false });
        if (c.status !== "enviado") throw new HttpError("Este contrato não está aguardando aceite.", 409);
        // Empresa nova: dados do próprio contrato (não do que o navegador mandou).
        let empresa = null;
        if (!c.companyId) {
          try {
            empresa = validarEmpresa(empresaDoContrato(c));
          } catch {
            throw new HttpError("Há um problema nos dados do contrato. Fale com a Fintria.", 409);
          }
        }
        const r = await int("pub_contract_sign", {
          p_token: body.token,
          p_code_hash: hashDoCodigo(body.token, codigo),
          p_hash: body.hash,
          p_name: nome,
          p_cpf: cpf,
          p_ip: ipDe(request),
          p_user_agent: navegadorDe(request),
          p_company: empresa,
        });
        if (!r.ok) throw new HttpError(r.error + (r.left > 0 ? ` Restam ${r.left} tentativas.` : ""), 400);
        await enviarAvisos(deps, 10);
        // Cópia do contrato assinado, com o registro do aceite, para o e-mail de quem assinou.
        let copia = false;
        try {
          const assinado = await int("pub_contract", { p_token: body.token, p_view: false });
          copia = await enviarCopiaAssinada(deps, int, assinado, body.token, `${origemDe(env, request)}/cliente.html#contrato/${body.token}`);
        } catch {
          copia = false;
        }
        return json({ ...r, copySent: copia });
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
