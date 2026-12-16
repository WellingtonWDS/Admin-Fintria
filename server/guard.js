// Proteção das páginas (middleware da Vercel e servidor local). As rotas /api/* fazem a
// própria checagem; aqui só se decide se a página pode abrir ou vai para o login.
// O cookie é conferido pela assinatura; a sessão no banco é conferida pela /api/auth.
import { configured, readSession } from "./session.js";

// cliente.html: proposta e contrato para o cliente; os dados só saem pela /api/public, com o
// código secreto do link.
// sw.js e manifest.webmanifest: aviso no navegador e instalação como aplicativo (sem dados).
const PUBLICAS = new Set(["/login.html", "/cliente.html", "/favicon.ico", "/favicon.svg", "/sw.js", "/manifest.webmanifest"]);

export function publicPath(path) {
  // Código e estilos não contêm dados (o repositório é público); os dados só saem pela API.
  return PUBLICAS.has(path) || path.startsWith("/assets/") || path.startsWith("/api/");
}

export function safeNext(value) {
  return typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    // Barra invertida e caracteres de controle (tab, quebra de linha): o navegador os ignora ou troca
    // por "/", e "/\t/site.com" vira "//site.com" (outro site).
    !/[\\\u0000-\u001f\u007f]/.test(value) &&
    !value.startsWith("/login.html") &&
    !value.startsWith("/api/")
    ? value
    : "/";
}

export async function guard(request, env, now = Date.now()) {
  const url = new URL(request.url);
  if (publicPath(url.pathname)) return null;
  if (!configured(env))
    return new Response("Acesso indisponível: configure AUTH_SESSION_SECRET na hospedagem.", {
      status: 503,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  if (await readSession(request.headers.get("cookie"), env, now)) return null;
  return new Response(null, {
    status: 303,
    headers: { Location: "/login.html?next=" + encodeURIComponent(url.pathname + url.search), "Cache-Control": "no-store" },
  });
}
