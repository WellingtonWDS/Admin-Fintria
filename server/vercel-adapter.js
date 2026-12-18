// Adapta req/res do Node (funções da Vercel) para Request/Response padrão.
import { createRoutes } from "./routes.js";

// Caminho e parâmetros da requisição original. A Vercel costuma entregar a URL original
// (/api/proposals?id=…); se entregar a reescrita (/api/index?__rota=proposals&id=…), a rota vem
// do parâmetro __rota, que o vercel.json acrescenta e que não chega aos handlers (nem o "rota"
// que a Vercel repete).
export function rotaDaRequisicao(url) {
  const incoming = new URL(url || "/", "http://local");
  const rota = incoming.searchParams.get("__rota");
  incoming.searchParams.delete("__rota");
  // A Vercel também repete o trecho como "rota=" (nome do parâmetro do vercel.json).
  if (rota !== null && incoming.searchParams.get("rota") === rota) incoming.searchParams.delete("rota");
  if (rota !== null && /^\/api(\/index)?\/?$/.test(incoming.pathname)) incoming.pathname = `/api/${rota}`;
  return incoming;
}

export async function handleVercel(req, res) {
  let stage = "request";
  let path = "?";
  try {
    const origin = process.env.APP_ORIGIN || `https://${req.headers.host}`;
    const incoming = rotaDaRequisicao(req.url);
    path = incoming.pathname;
    const target = new URL(origin);
    target.pathname = incoming.pathname;
    target.search = incoming.search;
    const request = new Request(target, {
      method: req.method,
      headers: req.headers,
      ...(req.method === "POST"
        ? { body: typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {}) }
        : {}),
    });
    stage = "handler";
    const response = await createRoutes({ env: process.env })(request);
    stage = "response";
    res.statusCode = response?.status || 404;
    response?.headers.forEach((v, k) => k !== "set-cookie" && res.setHeader(k, v));
    const cookies = response?.headers.getSetCookie() ?? [];
    if (cookies.length) res.setHeader("Set-Cookie", cookies);
    res.end(response ? await response.text() : "Not found");
  } catch {
    // Não registrar a exceção original: URLs, cabeçalhos e corpos podem conter segredos.
    console.error("ADMIN_API_FAILURE", { route: path, stage });
    res.statusCode = 503;
    res.setHeader("Cache-Control", "no-store");
    res.end("Serviço indisponível.");
  }
}
