// Login direto: o banco entrega o hash bcrypt só ao backend; a senha é conferida aqui.
import bcrypt from "bcryptjs";
import { createDb } from "./db.js";
import { base64url } from "./jwt.js";
import { HttpError } from "./http.js";
import { validarSenha } from "./password-policy.js";
import { SESSION_MS, issueMfaTicket, readMfaTicket } from "./session.js";
import { conferirCodigo, hashRecuperacao, pareceRecuperacao } from "./totp.js";
import { createVault } from "./vault.js";

// Hash de referência: gasta o mesmo tempo quando o e-mail não existe.
const HASH_FICTICIO = "$2a$12$CwTycUXWue0Thq9StjUM0uJ8.mXHM0bU7Tq7dBMmV9mNt0c3qFyVu";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const BCRYPT_COST = 12;

export function normalizarEmail(email) {
  if (typeof email !== "string") return null;
  const e = email.trim().toLowerCase();
  return e.length >= 3 && e.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null;
}

export async function bucket(email) {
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

  const sessaoValida = (s) => {
    if (!UUID.test(s?.userId) || !UUID.test(s?.sessionId) || !Number.isSafeInteger(s?.expiresAt) || s.expiresAt <= now())
      throw new HttpError("Resposta de sessão inválida.", 503);
    return s;
  };
  const validade = () => new Date(now() + SESSION_MS).toISOString();

  return {
    // Senha certa: abre a sessão, ou devolve {mfa: true, ticket} quando a pessoa tem a verificação
    // em duas etapas (a sessão só abre em loginMfa, com o código).
    // deviceToken: cookie do aparelho guardado; válido, dispensa o código (até 7 dias depois dele).
    async login(email, password, deviceToken = null) {
      email = normalizarEmail(email);
      if (!email || typeof password !== "string" || !password || new TextEncoder().encode(password).length > 72)
        throw new HttpError("Informe e-mail e senha válidos.", 400);
      const userId = await conferirSenha(email, password);
      if (!userId) throw new HttpError("E-mail ou senha inválidos.", 401);
      const mfa = await db.gateway("mfa_login_lookup", {}, userId);
      if (mfa?.enabled) {
        const guardada = deviceToken && (await db.gateway("mfa_trusted_session", { p_expires_at: validade(), p_token_hash: await bucket(deviceToken) }, userId));
        if (guardada) return sessaoValida(guardada);
        return { mfa: true, ticket: await issueMfaTicket(env, userId, now()) };
      }
      return sessaoValida(await db.gateway("open_session", { p_expires_at: validade() }, userId));
    },
    async loginMfa(ticket, codigo, { guardarAparelho = true } = {}) {
      const userId = await readMfaTicket(env, ticket, now());
      if (!userId) throw new HttpError("O tempo para informar o código acabou. Entre de novo com e-mail e senha.", 401);
      if (typeof codigo !== "string" || codigo.length > 40) throw new HttpError("Informe o código.", 400);
      // Limite de tentativas por pessoa (mesma regra do login: janela de 15 minutos).
      await db.gateway("login_attempt", { p_bucket: await bucket(`mfa:${userId}`) });
      const m = await db.gateway("mfa_login_lookup", {}, userId);
      if (!m?.enabled) throw new HttpError("Entre de novo com e-mail e senha.", 401);
      let passo = null;
      let recuperacao = null;
      if (/^\s*\d{3}\s?\d{3}\s*$/.test(codigo)) {
        const segredo = createVault(env).decifrar(m.secret, `mfa:${userId}`);
        passo = conferirCodigo(segredo, codigo, now(), Number(m.lastStep) || 0);
        if (passo === null) throw new HttpError("Código inválido ou vencido. Confira a hora do celular e use o código atual.", 401);
      } else if (pareceRecuperacao(codigo)) recuperacao = hashRecuperacao(codigo);
      else throw new HttpError("Código inválido.", 401);
      const sessao = sessaoValida(await db.gateway("mfa_open_session", { p_expires_at: validade(), p_step: passo, p_recovery: recuperacao }, userId));
      if (!guardarAparelho) return sessao;
      // Guarda o aparelho por 7 dias. Se falhar, só pede o código de novo no próximo login.
      const deviceToken = base64url(crypto.getRandomValues(new Uint8Array(32)));
      try {
        await db.gateway("mfa_trust_device", { p_token_hash: await bucket(deviceToken) }, userId);
        return { ...sessao, deviceToken };
      } catch {
        return sessao;
      }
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
