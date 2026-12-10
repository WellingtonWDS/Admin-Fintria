// Login direto: o banco entrega o hash bcrypt só ao backend; a senha é conferida aqui.
import bcrypt from "bcryptjs";
import { createDb } from "./db.js";
import { HttpError } from "./http.js";
import { validarSenha } from "./password-policy.js";
import { SESSION_MS } from "./session.js";

// Hash de referência: gasta o mesmo tempo quando o e-mail não existe.
const HASH_FICTICIO = "$2a$12$CwTycUXWue0Thq9StjUM0uJ8.mXHM0bU7Tq7dBMmV9mNt0c3qFyVu";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const BCRYPT_COST = 12;

export function normalizarEmail(email) {
  if (typeof email !== "string") return null;
  const e = email.trim().toLowerCase();
  return e.length >= 3 && e.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null;
}

async function bucket(email) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email));
  return Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, "0")).join("");
}

export function createIdentity(env, options = {}) {
  const now = options.now ?? Date.now;
  const db = createDb(env, options);

  async function conferirSenha(email, password) {
    await db.gateway("login_attempt", { p_bucket: await bucket(email) });
    const r = await db.gateway("login_lookup", { p_email: email });
    const encontrado = r?.found === true && typeof r.hash === "string" && UUID.test(r.userId || "");
    const valido = await bcrypt.compare(password, encontrado ? r.hash : HASH_FICTICIO);
    return encontrado && valido ? r.userId : null;
  }

  return {
    async login(email, password) {
      email = normalizarEmail(email);
      if (!email || typeof password !== "string" || !password || new TextEncoder().encode(password).length > 72)
        throw new HttpError("Informe e-mail e senha válidos.", 400);
      const userId = await conferirSenha(email, password);
      if (!userId) throw new HttpError("E-mail ou senha inválidos.", 401);
      const s = await db.gateway("open_session", { p_expires_at: new Date(now() + SESSION_MS).toISOString() }, userId);
      if (!UUID.test(s?.userId) || !UUID.test(s?.sessionId) || !Number.isSafeInteger(s?.expiresAt) || s.expiresAt <= now())
        throw new HttpError("Resposta de sessão inválida.", 503);
      return s;
    },
    getIdentity: (session) => db.actor(session)("get_identity"),
    logout: (session) => db.actor(session)("revoke_session"),
    async changePassword(session, currentPassword, newPassword) {
      const erro = validarSenha(newPassword);
      if (erro) throw new HttpError(erro, 400);
      if (typeof currentPassword !== "string" || !currentPassword)
        throw new HttpError("Informe a senha atual.", 400);
      if (currentPassword === newPassword) throw new HttpError("A nova senha precisa ser diferente da atual.", 400);
      const me = await db.actor(session)("get_identity");
      const userId = await conferirSenha(me.email, currentPassword);
      if (userId !== me.id) throw new HttpError("A senha atual não confere.", 400);
      return db.actor(session)("change_own_password", { p_password_hash: await bcrypt.hash(newPassword, BCRYPT_COST) });
    },
  };
}
