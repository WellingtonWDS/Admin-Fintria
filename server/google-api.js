// /api/google — conexão de cada pessoa com o próprio Google Agenda (OAuth 2.0).
// GET  ?action=connect          leva ao Google para autorizar
// GET  ?code=&state= | ?error=  retorno do Google: guarda o acesso (cifrado) e volta para a Agenda
// POST {action:"disconnect"}    esquece a conexão e revoga o acesso no Google
// O resultado da conexão volta como #/m/agenda/google/<situação> (conectado, negado, escopo,
// expirado, falha, config, cofre).
import { createDb } from "./db.js";
import { GoogleError, createGoogle } from "./google.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { readSession } from "./session.js";
import { createVault } from "./vault.js";
import { tokenAad } from "./agenda-api.js";

const voltar = (situacao) =>
  new Response(null, { status: 303, headers: { Location: `/#/m/agenda/google/${situacao}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

export function createGoogleHandler({ env, fetchImpl = fetch, now = Date.now }) {
  const vault = createVault(env);
  const google = createGoogle({ env, fetchImpl, now });

  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 1024) : null;
      const url = new URL(request.url);
      const retorno = `${url.origin}/api/google`;
      const session = await readSession(request.headers.get("cookie"), env, now());

      if (request.method === "POST") {
        if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
        if (body.action !== "disconnect") throw new HttpError("Ação inválida.", 400);
        const rpc = createDb(env, { fetchImpl, now }).actor(session);
        const r = await rpc("google_account_delete");
        if (r?.cipher) {
          google.esquecer(session.userId);
          try {
            await google.revogar(vault.decifrar(r.cipher, tokenAad(session.userId)));
          } catch {}
        }
        return json({ ok: true });
      }

      const p = url.searchParams;
      if (!session)
        return new Response(null, { status: 303, headers: { Location: "/login.html?next=" + encodeURIComponent("/#/m/agenda"), "Cache-Control": "no-store" } });
      const rpc = createDb(env, { fetchImpl, now }).actor(session);

      if (p.get("action") === "connect") {
        if (!google.configurado) return voltar("config");
        if (!vault.configurado) return voltar("cofre");
        await rpc("google_account_token"); // confere o acesso ao módulo
        return new Response(null, { status: 303, headers: { Location: google.urlAutorizacao(session, retorno), "Cache-Control": "no-store" } });
      }

      // Retorno do Google.
      if (p.has("error")) return voltar("negado");
      const nonce = google.conferirState(p.get("state"), session);
      if (!nonce) return voltar("expirado");
      const code = p.get("code");
      if (!code || code.length > 2000) return voltar("falha");
      let conta;
      try {
        conta = await google.trocarCodigo(code, nonce, retorno);
      } catch (e) {
        return voltar(e instanceof GoogleError && e.message === "escopo" ? "escopo" : "falha");
      }
      if (!vault.configurado) return voltar("cofre");
      await rpc("google_account_save", { p_email: conta.email, p_cipher: vault.cifrar(conta.refreshToken, tokenAad(session.userId)) });
      google.esquecer(session.userId);
      return voltar("conectado");
    } catch (error) {
      if (request.method === "GET" && error instanceof HttpError && error.status !== 405) return voltar(error.status === 403 ? "sem-acesso" : "falha");
      return errorResponse(error);
    }
  };
}
