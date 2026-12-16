// Utilitários HTTP comuns às rotas /api/*.
import { bearerToken } from "./session.js";
export const JSON_HEADERS = {
  "Cache-Control": "private, no-store",
  "Content-Type": "application/json; charset=utf-8",
};

export class HttpError extends Error {
  constructor(message, status = 503, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

export function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
}

export function errorResponse(error, extra = {}) {
  if (error instanceof HttpError) return json({ error: error.message }, error.status, extra);
  // Não registrar a exceção original: pode conter dados da requisição.
  console.error("ADMIN_API_FAILURE", error?.name || "Error");
  return json({ error: "Serviço indisponível. Tente novamente em instantes." }, 503, extra);
}

// Gravações: só POST, da mesma origem e em JSON (proteção contra CSRF).
// bearer: a rota também atende o aplicativo da área de trabalho, que se identifica pelo cabeçalho
// Authorization (outro site não consegue enviá-lo sem CORS, que a API não libera); nesse caso,
// sem cookie, a origem não é exigida.
export async function readWrite(request, limit = 8192, { bearer = false } = {}) {
  if (request.method !== "POST") throw new HttpError("Método não permitido.", 405);
  const url = new URL(request.url);
  const doAplicativo = bearer && bearerToken(request) && !request.headers.get("cookie");
  if (!doAplicativo && request.headers.get("origin") !== url.origin) throw new HttpError("Origem inválida.", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new HttpError("Formato inválido.", 415);
  const raw = await request.text();
  if (raw.length > limit) throw new HttpError("Requisição muito grande.", 413);
  try {
    const body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError("Requisição inválida.", 400);
  }
}

export function allow(request, methods) {
  if (!methods.includes(request.method))
    throw new HttpError("Método não permitido.", 405);
}
