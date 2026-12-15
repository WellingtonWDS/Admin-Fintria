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

export async function issueSession(env, identity, now = Date.now()) {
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
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(env.AUTH_SESSION_SECRET, ["sign"]), encoder.encode(payload));
  return `${payload}.${base64url(signature)}`;
}

export async function readSession(cookieHeader, env, now = Date.now()) {
  try {
    if (!configured(env)) return null;
    const token = cookieHeader
      ?.split(";")
      .map((v) => v.trim())
      .find((v) => v.startsWith(COOKIE + "="))
      ?.slice(COOKIE.length + 1);
    if (!token || token.length > 1024) return null;
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const ok = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(env.AUTH_SESSION_SECRET, ["verify"]),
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
