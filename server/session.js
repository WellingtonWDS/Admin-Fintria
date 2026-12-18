// Cookie de sessão: HttpOnly, assinado com HMAC (AUTH_SESSION_SECRET), validade de até 12 h.
// O cookie só identifica a sessão; a cada chamada ao banco, a sessão é conferida lá
// (revogação, usuário inativo), pois o JWT curto enviado ao PostgREST carrega o sessionId.
import { base64url, hmacKey } from "./jwt.js";

export const COOKIE = "fa_session";
export const SESSION_MS = 12 * 60 * 60 * 1000;
const encoder = new TextEncoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function configured(env) {
  return typeof env.AUTH_SESSION_SECRET === "string" && env.AUTH_SESSION_SECRET.length >= 32;
}

function decode(value) {
  if (!/^[\w-]+$/.test(value)) throw new Error("Token inválido");
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
}

const chaveSessao = (env, uso) => hmacKey(env.AUTH_SESSION_SECRET, uso);
// Token do aplicativo (Authorization: Bearer): mesmo formato do cookie, assinado com outra chave
// derivada, para que um não sirva no lugar do outro.
const chaveAparelho = (env, uso) => hmacKey(`${env.AUTH_SESSION_SECRET}:device`, uso);

export const issueSession = (env, identity, now = Date.now()) => emitir(env, identity, now, chaveSessao);
export const issueBearer = (env, identity, now = Date.now()) => emitir(env, identity, now, chaveAparelho);

async function emitir(env, identity, now, chave) {
  const payload = base64url(
    encoder.encode(
      JSON.stringify({
        iat: now,
        exp: Math.min(identity.expiresAt, now + SESSION_MS),
        userId: identity.userId,
        sessionId: identity.sessionId,
      }),
    ),
  );
  const signature = await crypto.subtle.sign("HMAC", await chave(env, ["sign"]), encoder.encode(payload));
  return `${payload}.${base64url(signature)}`;
}

export async function readSession(cookieHeader, env, now = Date.now()) {
  const token = cookieHeader
    ?.split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(COOKIE + "="))
    ?.slice(COOKIE.length + 1);
  return ler(token, env, now, chaveSessao);
}

// "Authorization: Bearer <token>" do aplicativo da área de trabalho.
export function bearerToken(request) {
  const m = /^Bearer ([\w.-]{20,1024})$/.exec(request.headers.get("authorization") || "");
  return m ? m[1] : null;
}
export const readBearer = (request, env, now = Date.now()) => ler(bearerToken(request), env, now, chaveAparelho);

// Sessão da requisição: cookie do navegador ou, sem cookie, o token do aplicativo.
export async function requestSession(request, env, now = Date.now()) {
  return (await readSession(request.headers.get("cookie"), env, now)) || (await readBearer(request, env, now));
}

async function ler(token, env, now, chave) {
  try {
    if (!configured(env)) return null;
    if (!token || token.length > 1024) return null;
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const ok = await crypto.subtle.verify(
      "HMAC",
      await chave(env, ["verify"]),
      decode(parts[1]),
      encoder.encode(parts[0]),
    );
    if (!ok) return null;
    const v = JSON.parse(new TextDecoder().decode(decode(parts[0])));
    return Number.isSafeInteger(v.iat) &&
      Number.isSafeInteger(v.exp) &&
      v.iat <= now &&
      v.exp > v.iat &&
      v.exp <= v.iat + SESSION_MS &&
      now < v.exp &&
      UUID.test(v.userId) &&
      UUID.test(v.sessionId)
      ? { userId: v.userId, sessionId: v.sessionId, exp: v.exp }
      : null;
  } catch {
    return null;
  }
}

const secure = (request) => (new URL(request.url).protocol === "https:" ? "; Secure" : "");

export function sessionCookie(request, token, expiresAt, now = Date.now()) {
  const maxAge = Math.max(0, Math.floor((expiresAt - now) / 1000));
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}; Expires=${new Date(expiresAt).toUTCString()}${secure(request)}`;
}

export function clearCookie(request) {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure(request)}`;
}

// Aparelho guardado da verificação em duas etapas: valor aleatório (o banco guarda o hash),
// só vai para /api/auth e dura 7 dias (o banco confere a validade de novo).
export const COOKIE_APARELHO = "fa_mfa_device";
export function deviceCookie(request, token) {
  return `${COOKIE_APARELHO}=${token}; Path=/api/auth; HttpOnly; SameSite=Strict; Max-Age=${7 * 24 * 3600}${secure(request)}`;
}
export function readDeviceCookie(cookieHeader) {
  const v = cookieHeader
    ?.split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(COOKIE_APARELHO + "="))
    ?.slice(COOKIE_APARELHO.length + 1);
  return v && /^[\w-]{43}$/.test(v) ? v : null;
}

// Passe da segunda etapa do login: depois da senha certa, vale 5 minutos para informar o código.
// Assinado com outra chave derivada (não serve como cookie de sessão, nem o contrário).
const TICKET_MS = 5 * 60 * 1000;
const chaveTicket = (env) => hmacKey(`${env.AUTH_SESSION_SECRET}:mfa`, ["sign", "verify"]);

export async function issueMfaTicket(env, userId, now = Date.now()) {
  const payload = base64url(encoder.encode(JSON.stringify({ p: "mfa", userId, exp: now + TICKET_MS })));
  const sig = await crypto.subtle.sign("HMAC", await chaveTicket(env), encoder.encode(payload));
  return `${payload}.${base64url(sig)}`;
}

export async function readMfaTicket(env, ticket, now = Date.now()) {
  try {
    if (!configured(env) || typeof ticket !== "string" || ticket.length > 512) return null;
    const [payload, sig, ...resto] = ticket.split(".");
    if (resto.length || !payload || !sig) return null;
    if (!(await crypto.subtle.verify("HMAC", await chaveTicket(env), decode(sig), encoder.encode(payload)))) return null;
    const v = JSON.parse(new TextDecoder().decode(decode(payload)));
    return v.p === "mfa" && UUID.test(v.userId) && Number.isSafeInteger(v.exp) && now < v.exp && v.exp <= now + TICKET_MS ? v.userId : null;
  } catch {
    return null;
  }
}
