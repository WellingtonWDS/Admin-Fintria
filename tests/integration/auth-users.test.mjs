// Integração completa: servidor da aplicação + PostgREST 14.15 + PostgreSQL 17 reais.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { signJwt } from "../../server/jwt.js";
import { client, startDb } from "../helpers/db-harness.mjs";

let db, server, base;
const ADMIN = { email: "admin@teste.local", password: "SenhaAdmin123", nova: "NovaSenhaAdmin456" };

before(async () => {
  db = await startDb({ adminEmail: ADMIN.email, adminPassword: ADMIN.password, senhaProvisoria: true });
  const env = {
    AUTH_SESSION_SECRET: randomBytes(32).toString("hex"),
    DB_API_URL: db.apiUrl,
    DB_JWT_SECRET: db.jwtSecret,
    DB_ALLOW_LOCAL_HTTP: "true",
  };
  server = createDevServer({ env });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.close();
  db?.stop();
});

const rpc = (name, token, body = {}) =>
  fetch(`${db.apiUrl}/rpc/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
const now = () => Math.floor(Date.now() / 1000);

describe("banco protegido", () => {
  test("sem JWT, nenhuma função responde", async () => {
    // 401 pela checagem de sessão ou 404 porque o papel anônimo nem enxerga a função.
    for (const name of ["list_users", "get_identity", "login_lookup", "open_session", "check_session"]) {
      const r = await rpc(name);
      assert.ok([401, 404].includes(r.status), `${name}: ${r.status}`);
    }
  });

  test("JWT assinado com outra chave é recusado", async () => {
    const token = await signJwt({ role: "adm_identity_gateway", purpose: "identity", iss: "fintria-admin-api", aud: "fintria-admin-postgrest", iat: now(), exp: now() + 60, sub: "login" }, randomBytes(32).toString("hex"));
    assert.equal((await rpc("login_lookup", token, { p_email: ADMIN.email })).status, 401);
  });

  test("JWT de ator sem sessão válida no banco é recusado", async () => {
    const token = await signJwt({ role: "adm_authenticated", iss: "fintria-admin-api", aud: "fintria-admin-postgrest", iat: now(), exp: now() + 60, sub: crypto.randomUUID(), sid: crypto.randomUUID() }, db.jwtSecret);
    assert.equal((await rpc("list_users", token)).status, 401);
  });

  test("papel do gateway não acessa funções de usuário", async () => {
    const token = await signJwt({ role: "adm_identity_gateway", purpose: "identity", iss: "fintria-admin-api", aud: "fintria-admin-postgrest", iat: now(), exp: now() + 60, sub: "login" }, db.jwtSecret);
    const r = await rpc("list_users", token);
    assert.ok([401, 403].includes(r.status), `status ${r.status}`);
  });

  test("tabelas não ficam expostas pela API", async () => {
    const token = await signJwt({ role: "adm_identity_gateway", purpose: "identity", iss: "fintria-admin-api", aud: "fintria-admin-postgrest", iat: now(), exp: now() + 60, sub: "login" }, db.jwtSecret);
    const r = await fetch(`${db.apiUrl}/users`, { headers: { Authorization: `Bearer ${token}` } });
    assert.notEqual(r.status, 200);
  });
});

describe("login, sessão e usuários", () => {
  const admin = () => client(base);
  let a, u, userId;

  test("páginas exigem login", async () => {
    const r = await fetch(base + "/", { redirect: "manual" });
    assert.equal(r.status, 303);
    assert.match(r.headers.get("location"), /^\/login\.html\?next=/);
    assert.equal((await fetch(base + "/login.html")).status, 200);
    assert.equal((await fetch(base + "/assets/css/app.css")).status, 200);
  });

  test("senha errada e e-mail inexistente têm a mesma resposta", async () => {
    const c = admin();
    const r1 = await c.login(ADMIN.email, "errada123456");
    const r2 = await c.login("ninguem@teste.local", "errada123456");
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r1.data.error, r2.data.error);
    assert.equal(c.cookie, "");
  });

  test("POST de outra origem é recusado", async () => {
    const r = await fetch(base + "/api/auth", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: JSON.stringify({ action: "login", email: ADMIN.email, password: ADMIN.password }) });
    assert.equal(r.status, 403);
  });

  test("admin entra e precisa trocar a senha provisória", async () => {
    a = admin();
    const r = await a.login(ADMIN.email, ADMIN.password);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("set-cookie"), /HttpOnly; SameSite=Lax/);
    const me = await a.request("/api/auth");
    assert.equal(me.status, 200);
    assert.equal(me.data.user.isAdmin, true);
    assert.equal(me.data.user.mustChangePassword, true);
    assert.deepEqual(me.data.user.modules.map((m) => [m.key, m.access]), [["empresas", "write"], ["precificacao", "write"], ["crm", "write"], ["propostas", "write"], ["contratos", "write"], ["tarefas", "write"], ["agenda", "write"], ["rentabilidade", "write"], ["apoio", "write"]]);
    assert.equal((await a.request("/", null)).status, 200);
    // Com a senha provisória, o banco recusa o resto da API (não só a tela).
    const bloqueado = await a.request("/api/users");
    assert.equal(bloqueado.status, 403);
    assert.match(bloqueado.data.error, /senha provisória/);
  });

  test("troca de senha confere a atual e as regras", async () => {
    assert.equal((await a.request("/api/account", { action: "changePassword", currentPassword: "outra-senha-1", newPassword: ADMIN.nova })).status, 400);
    assert.equal((await a.request("/api/account", { action: "changePassword", currentPassword: ADMIN.password, newPassword: "curta1" })).status, 400);
    assert.equal((await a.request("/api/account", { action: "changePassword", currentPassword: ADMIN.password, newPassword: "semnumerosaqui" })).status, 400);
    const r = await a.request("/api/account", { action: "changePassword", currentPassword: ADMIN.password, newPassword: ADMIN.nova });
    assert.equal(r.status, 200, r.text);
    assert.equal((await a.request("/api/auth")).data.user.mustChangePassword, false);
    assert.equal((await admin().login(ADMIN.email, ADMIN.password)).status, 401);
  });

  test("admin cadastra usuário com módulos", async () => {
    const lista = await a.request("/api/users");
    assert.equal(lista.status, 200);
    assert.equal(lista.data.users.length, 1);
    assert.deepEqual(lista.data.modules.map((m) => m.key), ["empresas", "precificacao", "crm", "propostas", "contratos", "tarefas", "agenda", "rentabilidade", "apoio"]);
    const r = await a.request("/api/users", {
      action: "create", name: "  Maria Souza ", email: "Maria@Teste.Local", password: "Provisoria123", isAdmin: false,
      modules: [{ key: "precificacao", access: "write" }, { key: "propostas", access: "read" }],
    });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.data.user.email, "maria@teste.local");
    assert.equal(r.data.user.name, "Maria Souza");
    assert.equal(r.data.user.mustChangePassword, true);
    userId = r.data.user.id;
    assert.equal((await a.request("/api/users", { action: "create", name: "Outra", email: "maria@teste.local", password: "Provisoria123", modules: [] })).status, 409);
    assert.equal((await a.request("/api/users", { action: "create", name: "Outra", email: "x@teste.local", password: "Provisoria123", modules: [{ key: "inexistente", access: "write" }] })).status, 400);
    assert.equal((await a.request("/api/users", { action: "create", name: "Outra", email: "x@teste.local", password: "Provisoria123", modules: [{ key: "precificacao", access: "write" }, { key: "precificacao", access: "read" }] })).status, 400);
    assert.equal((await a.request("/api/users", { action: "create", name: "Outra", email: "x@teste.local", password: "fraca", modules: [] })).status, 400);
  });

  test("usuário vê só os módulos liberados e não administra", async () => {
    u = client(base);
    assert.equal((await u.login("maria@teste.local", "Provisoria123")).status, 200);
    const me = (await u.request("/api/auth")).data.user;
    assert.equal(me.isAdmin, false);
    assert.deepEqual(me.modules.map((m) => [m.key, m.access]), [["precificacao", "write"], ["propostas", "read"]]);
    assert.equal((await u.request("/api/users")).status, 403);
    assert.equal((await u.request("/api/users", { action: "create", name: "X", email: "y@teste.local", password: "Provisoria123", modules: [] })).status, 403);
  });

  test("edição confere a revisão e atualiza os módulos", async () => {
    const atual = (await a.request("/api/users")).data.users.find((x) => x.id === userId);
    const base_ = { action: "save", id: userId, name: atual.name, email: atual.email, isAdmin: false, active: true };
    assert.equal((await a.request("/api/users", { ...base_, revision: atual.revision + 5, modules: [] })).status, 409);
    const r = await a.request("/api/users", { ...base_, revision: atual.revision, modules: [{ key: "tarefas", access: "write" }] });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.user.revision, atual.revision + 1);
    assert.deepEqual((await u.request("/api/auth")).data.user.modules.map((m) => m.key), ["tarefas"]);
  });

  test("perfis de acesso: padrões, usuário com perfil, alterar, criar e excluir", async () => {
    const l = (await a.request("/api/users")).data;
    assert.deepEqual(l.profiles.map((p) => p.name), ["Comercial", "Gerência", "Operação", "Sucesso do Cliente"]);
    const ger = l.profiles.find((p) => p.name === "Gerência");
    assert.equal(ger.modules.length, l.modules.length);
    assert.ok(ger.modules.every((m) => m.access === "write"));
    const com = l.profiles.find((p) => p.name === "Comercial");
    const chaves = (lista) => lista.map((m) => `${m.key}:${m.access}`);
    assert.deepEqual(chaves(com.modules), ["empresas:read", "precificacao:read", "crm:write", "propostas:write", "contratos:write", "tarefas:write", "agenda:write"]);

    // Usuário com perfil: os módulos vêm do perfil, mesmo que a lista enviada seja outra.
    let atual = l.users.find((x) => x.id === userId);
    const base_ = { action: "save", id: userId, name: atual.name, email: atual.email, isAdmin: false, active: true, modules: [] };
    let r = await a.request("/api/users", { ...base_, revision: atual.revision, profileId: com.id });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.user.profileId, com.id);
    assert.deepEqual(chaves((await u.request("/api/auth")).data.user.modules), chaves(com.modules));
    assert.equal((await a.request("/api/users", { ...base_, revision: r.data.user.revision, profileId: "nao-existe" })).status, 400);

    // Alterar o perfil atualiza quem o usa.
    r = await a.request("/api/users", { action: "profileSave", id: com.id, revision: com.revision, name: "Comercial", description: com.description, modules: [{ key: "crm", access: "write" }] });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.profile.users, 1);
    assert.deepEqual(chaves((await u.request("/api/auth")).data.user.modules), ["crm:write"]);
    assert.equal((await a.request("/api/users", { action: "profileSave", id: com.id, revision: com.revision, name: "Comercial", modules: [] })).status, 409);

    // Criar: nome repetido, módulo inválido, só admin.
    assert.equal((await a.request("/api/users", { action: "profileSave", id: null, name: " operação ", modules: [] })).status, 409);
    assert.equal((await a.request("/api/users", { action: "profileSave", id: null, name: "Financeiro", modules: [{ key: "x", access: "write" }] })).status, 400);
    assert.equal((await u.request("/api/users", { action: "profileSave", id: null, name: "Financeiro", modules: [] })).status, 403);
    r = await a.request("/api/users", { action: "profileSave", id: null, name: "Financeiro", description: "Rentabilidade", modules: [{ key: "rentabilidade", access: "read" }] });
    assert.equal(r.status, 201, r.text);

    // Excluir: quem usava fica Personalizado, com os mesmos módulos.
    assert.equal((await a.request("/api/users", { action: "profileDelete", id: com.id })).status, 200);
    atual = (await a.request("/api/users")).data.users.find((x) => x.id === userId);
    assert.equal(atual.profileId, null);
    assert.deepEqual(chaves(atual.modules), ["crm:write"]);
    assert.equal((await a.request("/api/users", { action: "profileDelete", id: com.id })).status, 404);
  });

  test("admin não se desativa nem tira o próprio perfil", async () => {
    const eu = (await a.request("/api/users")).data.users.find((x) => x.email === ADMIN.email);
    const r = await a.request("/api/users", { action: "save", id: eu.id, revision: eu.revision, name: eu.name, email: eu.email, isAdmin: true, active: false, modules: [] });
    assert.equal(r.status, 400);
    const r2 = await a.request("/api/users", { action: "save", id: eu.id, revision: eu.revision, name: eu.name, email: eu.email, isAdmin: false, active: true, modules: [] });
    assert.equal(r2.status, 400);
    assert.equal((await a.request("/api/users", { action: "resetPassword", id: eu.id, password: "Provisoria999" })).status, 400);
  });

  test("desativar encerra a sessão do usuário e bloqueia o login", async () => {
    const atual = (await a.request("/api/users")).data.users.find((x) => x.id === userId);
    const r = await a.request("/api/users", { action: "save", id: userId, revision: atual.revision, name: atual.name, email: atual.email, isAdmin: false, active: false, modules: [] });
    assert.equal(r.status, 200, r.text);
    const me = await u.request("/api/auth");
    assert.equal(me.status, 401);
    assert.match(me.headers.get("set-cookie"), /Max-Age=0/);
    assert.equal((await client(base).login("maria@teste.local", "Provisoria123")).status, 401);
  });

  test("senha provisória nova reativa o acesso e derruba a antiga", async () => {
    const atual = (await a.request("/api/users")).data.users.find((x) => x.id === userId);
    await a.request("/api/users", { action: "save", id: userId, revision: atual.revision, name: atual.name, email: atual.email, isAdmin: false, active: true, modules: [] });
    const r = await a.request("/api/users", { action: "resetPassword", id: userId, password: "OutraProvisoria1" });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.user.mustChangePassword, true);
    assert.equal((await client(base).login("maria@teste.local", "Provisoria123")).status, 401);
    const c = client(base);
    assert.equal((await c.login("maria@teste.local", "OutraProvisoria1")).status, 200);
    assert.deepEqual((await c.request("/api/auth")).data.user.modules, []);
  });

  test("sair revoga a sessão mesmo que o cookie seja reaproveitado", async () => {
    const c = client(base);
    await c.login(ADMIN.email, ADMIN.nova);
    const guardado = c.cookie;
    assert.equal((await c.request("/api/auth", { action: "logout" })).status, 200);
    c.cookie = guardado;
    assert.equal((await c.request("/api/auth")).status, 401);
    assert.equal((await c.request("/api/users")).status, 401);
  });

  test("trocar a senha encerra as outras sessões", async () => {
    const outra = client(base);
    await outra.login(ADMIN.email, ADMIN.nova);
    assert.equal((await a.request("/api/account", { action: "changePassword", currentPassword: ADMIN.nova, newPassword: "TerceiraSenha789" })).status, 200);
    assert.equal((await outra.request("/api/auth")).status, 401);
    assert.equal((await a.request("/api/auth")).status, 200);
  });

  test("tentativas repetidas são bloqueadas por e-mail", async () => {
    const c = client(base);
    for (let i = 0; i < 10; i++) assert.equal((await c.login("alvo@teste.local", "errada123456")).status, 401);
    const r = await c.login("alvo@teste.local", "errada123456");
    assert.equal(r.status, 429);
    assert.equal((await client(base).login(ADMIN.email, "TerceiraSenha789")).status, 200);
  });

  test("auditoria registra as ações administrativas", () => {
    const acoes = db.psql("SELECT string_agg(DISTINCT action, ',' ORDER BY action) FROM adm_private.audit;");
    for (const a_ of ["account.password_change", "login", "logout", "user.bootstrap_admin", "user.create", "user.password_reset", "user.update"])
      assert.ok(acoes.split(",").includes(a_), `falta ${a_} em ${acoes}`);
    assert.doesNotMatch(db.psql("SELECT details::text FROM adm_private.audit;"), /\$2[aby]\$/);
  });

  test("has_module respeita o nível de acesso", () => {
    const sessao = db.psql(`INSERT INTO adm_private.sessions (user_id, expires_at) VALUES ('${userId}', now() + interval '1 hour') RETURNING id;`).split("\n")[0];
    db.psql(`INSERT INTO adm_private.user_modules (user_id, module_key, access) VALUES ('${userId}', 'precificacao', 'read');`);
    const claims = JSON.stringify({ role: "adm_authenticated", iss: "fintria-admin-api", aud: "fintria-admin-postgrest", sub: userId, sid: sessao });
    const r = db.psql(`SELECT set_config('request.jwt.claims', '${claims}', false) IS NOT NULL;
      SELECT adm_private.has_module('precificacao'), adm_private.has_module('precificacao', true), adm_private.has_module('contratos');`);
    assert.equal(r.split("\n").at(-1), "t|f|f");
  });
});
