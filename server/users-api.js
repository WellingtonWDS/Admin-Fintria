// /api/users — administração de usuários e dos módulos liberados (somente Admin; o banco confere).
// GET: {users, modules}; ?view=security: verificação em duas etapas da equipe.
// POST {action:"create"|"save"|"resetPassword", ...} | {action:"mfaEnforce", enforced} | {action:"mfaReset", id}.
import bcrypt from "bcryptjs";
import { createDb } from "./db.js";
import { BCRYPT_COST, normalizarEmail } from "./identity.js";
import { HttpError, allow, errorResponse, json, readWrite } from "./http.js";
import { validarSenha } from "./password-policy.js";
import { readSession } from "./session.js";
import { validarEquipe } from "../assets/js/shared/empresas.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function nome(v) {
  if (typeof v !== "string" || !v.trim() || v.trim().length > 160) throw new HttpError("Informe o nome (até 160 caracteres).", 400);
  return v.trim();
}
function email(v) {
  const e = normalizarEmail(v);
  if (!e) throw new HttpError("Informe um e-mail válido.", 400);
  return e;
}
function modulos(v) {
  if (!Array.isArray(v) || v.length > 100) throw new HttpError("Lista de módulos inválida.", 400);
  return v.map((m) => {
    if (!m || typeof m.key !== "string" || !["read", "write"].includes(m.access))
      throw new HttpError("Módulo ou nível de acesso inválido.", 400);
    return { key: m.key, access: m.access };
  });
}
async function hash(senha) {
  const erro = validarSenha(senha);
  if (erro) throw new HttpError(erro, 400);
  return bcrypt.hash(senha, BCRYPT_COST);
}
// team: ausente = não mexe; null = tira da equipe; objeto = dados de colaborador.
function equipe(body) {
  if (!("team" in body)) return undefined;
  try {
    return validarEquipe(body.team);
  } catch (error) {
    throw new HttpError(error.message, 400);
  }
}
function id(v) {
  if (typeof v !== "string" || !UUID.test(v)) throw new HttpError("Usuário inválido.", 400);
  return v;
}

export function createUsersHandler({ env, fetchImpl = fetch, now = Date.now }) {
  return async (request) => {
    try {
      allow(request, ["GET", "POST"]);
      const body = request.method === "POST" ? await readWrite(request, 8192) : null;
      const session = await readSession(request.headers.get("cookie"), env, now());
      if (!session) throw new HttpError("Sessão expirada. Entre novamente.", 401);
      const rpc = createDb(env, { fetchImpl, now }).actor(session);

      if (request.method === "GET") {
        if (new URL(request.url).searchParams.get("view") === "security") return json({ security: await rpc("security_get") });
        const [users, modules] = await Promise.all([rpc("list_users"), rpc("list_modules")]);
        return json({ users, modules });
      }
      const team = body.action === "create" || body.action === "save" ? equipe(body) : undefined;
      const comEquipe = async (user) =>
        team === undefined ? user : rpc("save_team_profile", { p_user_id: user.id, p_profile: team });
      if (body.action === "create") {
        const user = await rpc("create_user", {
          p_email: email(body.email),
          p_name: nome(body.name),
          p_password_hash: await hash(body.password),
          p_is_admin: body.isAdmin === true,
          p_modules: modulos(body.modules ?? []),
        });
        return json({ user: await comEquipe(user) }, 201);
      }
      if (body.action === "save") {
        if (!Number.isSafeInteger(body.revision) || body.revision < 1) throw new HttpError("Revisão inválida.", 400);
        const user = await rpc("save_user", {
          p_user_id: id(body.id),
          p_revision: body.revision,
          p_email: email(body.email),
          p_name: nome(body.name),
          p_is_admin: body.isAdmin === true,
          p_active: body.active === true,
          p_modules: modulos(body.modules ?? []),
        });
        return json({ user: await comEquipe(user) });
      }
      if (body.action === "resetPassword") {
        const user = await rpc("reset_user_password", { p_user_id: id(body.id), p_password_hash: await hash(body.password) });
        return json({ user });
      }
      if (body.action === "mfaEnforce") {
        if (typeof body.enforced !== "boolean") throw new HttpError("Informe se a verificação é obrigatória.", 400);
        return json({ security: await rpc("security_save", { p_enforced: body.enforced }) });
      }
      if (body.action === "mfaReset") return json({ security: await rpc("mfa_reset", { p_user: id(body.id) }) });
      throw new HttpError("Ação inválida.", 400);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
