// /api/contaazul — mensalidades da Fintria no Conta Azul (Fase 24). Só administrador (o banco confere).
// GET  ?action=connect               leva ao Conta Azul para autorizar
//      ?code=&state= | ?error=       retorno do Conta Azul: guarda o acesso (cifrado) e volta para a tela
//      ?view=overview                conexão, configuração e mensalidades dos contratos lançados
//      ?view=options                 serviços, contas financeiras e categorias de receita do Conta Azul
//      ?preview=<contrato>           resumo do que será lançado (sem chamar o Conta Azul)
// POST {action:"settings", settings} configuração única (serviço, forma de pagamento, conta, categoria)
//      {action:"launch", id}         lança o contrato: cliente (procura pelo CNPJ/CPF ou cria) e contrato recorrente
//      {action:"release", id}        libera um lançamento interrompido que não criou o contrato no Conta Azul
//      {action:"sync"}               atualiza a cópia das contas a receber
//      {action:"disconnect"}         esquece a conexão (o vínculo dos contratos lançados fica)
// O resultado da conexão volta como #/m/contratos/contaazul/<situação>.
import { ContaAzulError, createContaAzul, sincronizar } from "./contaazul.js";
import { createDb } from "./db.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { readSession } from "./session.js";
import { contratoParaContaAzul, pessoaParaContaAzul, resumoDoLancamento, validarConfig } from "../assets/js/shared/contaazul.js";
import { uuid } from "./proposals-api.js";

const voltar = (situacao) =>
  new Response(null, { status: 303, headers: { Location: `/#/m/contratos/contaazul/${situacao}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

// Erro do Conta Azul vira resposta 502 com a mensagem (já em português).
const erroCa = (e) => (e instanceof ContaAzulError ? new HttpError(e.message, 502) : e);

export function createContaAzulHandler({ env, fetchImpl = fetch, now = Date.now }) {
  const ca = createContaAzul({ env, fetchImpl, now });

  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 4096) : null;
      const url = new URL(request.url);
      const retorno = `${url.origin}/api/contaazul`;
      const session = await readSession(request.headers.get("cookie"), env, now());
      const p = url.searchParams;
      const navegacao = request.method === "GET" && !p.has("view") && !p.has("preview");
      if (!session) {
        if (navegacao) return new Response(null, { status: 303, headers: { Location: "/login.html?next=" + encodeURIComponent("/#/m/contratos/contaazul"), "Cache-Control": "no-store" } });
        throw new HttpError("Sessão expirada. Entre novamente.", 401);
      }
      const rpc = createDb(env, { fetchImpl, now }).actor(session);

      if (request.method === "GET") {
        if (p.get("view") === "overview") return json({ ...(await rpc("ca_overview")), configured: ca.configurado, vault: ca.cofre });
        if (p.get("view") === "options") {
          await rpc("ca_overview"); // só administrador
          try {
            const acesso = await ca.acesso(rpc);
            const [servicos, contas, categorias] = await Promise.all([
              ca.api(acesso, "GET", "/v1/servicos", { query: { pagina: 1, tamanho_pagina: 100 } }),
              ca.api(acesso, "GET", "/v1/financeiro/contas-financeiras", { query: { pagina: 1, tamanho_pagina: 100, apenas_ativo: true } }),
              ca.api(acesso, "GET", "/v1/financeiro/categorias", { query: { pagina: 1, tamanho_pagina: 200, tipo: "RECEITA" } }),
            ]);
            const lista = (r, rotulo) => (Array.isArray(r?.itens) ? r.itens : []).filter((x) => x?.id).map((x) => ({ id: String(x.id), name: String(rotulo(x) || "").slice(0, 120) }));
            return json({
              services: lista(servicos, (x) => x.descricao || x.nome || x.codigo),
              accounts: lista(contas, (x) => x.nome),
              categories: lista(categorias, (x) => x.nome),
            });
          } catch (e) {
            throw erroCa(e);
          }
        }
        if (p.has("preview")) {
          const id = uuid(p.get("preview"), "Contrato inválido.");
          const [info, ov] = await Promise.all([rpc("ca_contract", { p_contract: id }), rpc("ca_overview")]);
          return json({ preview: resumoDoLancamento(info, ov.settings), link: info.link, connected: ov.connected });
        }
        if (p.get("action") === "connect") {
          await rpc("ca_overview"); // só administrador
          if (!ca.configurado) return voltar("config");
          if (!ca.cofre) return voltar("cofre");
          return new Response(null, { status: 303, headers: { Location: ca.urlAutorizacao(session, retorno), "Cache-Control": "no-store" } });
        }
        // Retorno do Conta Azul.
        if (p.has("error")) return voltar("negado");
        if (!ca.conferirState(p.get("state"), session)) return voltar("expirado");
        const code = p.get("code");
        if (!code || code.length > 2000) return voltar("falha");
        let cifra;
        try {
          cifra = await ca.conectar(code, retorno);
        } catch {
          return voltar("falha");
        }
        await rpc("ca_connect", { p_cipher: cifra });
        await sincronizar(ca, rpc, (await rpc("ca_overview")).today);
        return voltar("conectado");
      }

      if (body.action === "settings") {
        let cfg;
        try {
          cfg = validarConfig(body.settings);
        } catch (e) {
          throw new HttpError(e.message, 400);
        }
        await rpc("ca_settings_save", { p_settings: cfg });
        return json({ ok: true });
      }
      if (body.action === "release") {
        await rpc("ca_link_release", { p_contract: uuid(body.id, "Contrato inválido.") });
        return json({ ok: true });
      }
      if (body.action === "disconnect") {
        await rpc("ca_disconnect");
        return json({ ok: true });
      }
      if (body.action === "sync") {
        const r = await sincronizar(ca, rpc, (await rpc("ca_overview")).today);
        if (!r.ok) throw new HttpError(r.error, 502);
        return json(r);
      }
      if (body.action === "launch") {
        const id = uuid(body.id, "Contrato inválido.");
        const [info, ov] = await Promise.all([rpc("ca_contract", { p_contract: id }), rpc("ca_overview")]);
        const r = resumoDoLancamento(info, ov.settings);
        if (r.problemas.length) throw new HttpError(r.problemas[0], 409);
        // Reserva antes de chamar o Conta Azul: um segundo clique (outra aba, outro administrador) para aqui.
        await rpc("ca_link_reserve", { p_contract: id, p_amount: r.valor });
        let pessoaId, caContrato;
        let enviado = false;
        try {
          const acesso = await ca.acesso(rpc);
          // Cliente: procura pelo CNPJ/CPF (só números e formatado); se não achar, cadastra.
          const doc = info.doc.client.document;
          for (const documentos of [r.documento, doc]) {
            const achados = await ca.api(acesso, "GET", "/v1/pessoas", { query: { pagina: 1, tamanho_pagina: 10, documentos } });
            pessoaId = (achados?.items || achados?.itens || []).find((x) => String(x?.documento || "").replace(/\D/g, "") === r.documento)?.id;
            if (pessoaId) break;
          }
          if (!pessoaId) pessoaId = (await ca.api(acesso, "POST", "/v1/pessoas", { body: pessoaParaContaAzul(info.doc) }))?.id;
          if (!pessoaId) throw new ContaAzulError("O Conta Azul não devolveu o cliente cadastrado.");
          const prox = await ca.api(acesso, "GET", "/v1/contratos/proximo-numero");
          const numero = Number(typeof prox === "object" && prox ? (prox.numero ?? prox.proximo_numero ?? prox.proximoNumero) : prox);
          if (!Number.isInteger(numero) || numero < 1) throw new ContaAzulError("O Conta Azul não informou o número do próximo contrato.");
          enviado = true;
          caContrato = (await ca.api(acesso, "POST", "/v1/contratos", { body: contratoParaContaAzul(r, pessoaId, numero) }))?.id;
          if (!caContrato) throw new ContaAzulError("O Conta Azul não devolveu o contrato criado.");
        } catch (e) {
          // Só libera quando é certo que o contrato não foi criado: antes do envio, ou o Conta Azul recusou (4xx).
          const recusado = e instanceof ContaAzulError && e.status >= 400 && e.status < 500;
          if (!enviado || recusado) await rpc("ca_link_release", { p_contract: id }).catch(() => {});
          else if (e instanceof ContaAzulError) e.message += " Confira no Conta Azul se o contrato foi criado antes de tentar de novo.";
          throw erroCa(e);
        }
        await rpc("ca_link_save", { p_contract: id, p_person: String(pessoaId), p_ca_contract: String(caContrato), p_amount: r.valor });
        await sincronizar(ca, rpc, ov.today);
        return json({ ok: true, personId: pessoaId, caContractId: caContrato }, 201);
      }
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      if (request.method === "GET" && error instanceof HttpError && error.status !== 405 && !new URL(request.url).searchParams.has("view") && !new URL(request.url).searchParams.has("preview"))
        return voltar(error.status === 403 ? "sem-acesso" : "falha");
      return errorResponse(error);
    }
  };
}
