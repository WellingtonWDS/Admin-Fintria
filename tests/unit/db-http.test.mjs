import { test } from "node:test";
import assert from "node:assert/strict";
import { createDb } from "../../server/db.js";
import { HttpError, readWrite } from "../../server/http.js";
import { validarSenha } from "../../server/password-policy.js";
import { createRoutes } from "../../server/routes.js";

const env = { DB_API_URL: "https://api.fintria.com.br/admin", DB_JWT_SECRET: "s".repeat(40), AUTH_SESSION_SECRET: "a".repeat(40) };
const resposta = (status, body) => async () => new Response(body === undefined ? null : JSON.stringify(body), { status });

test("configuração do banco é validada", () => {
  assert.throws(() => createDb({ ...env, DB_JWT_SECRET: "" }), HttpError);
  assert.throws(() => createDb({ ...env, DB_JWT_SECRET: env.AUTH_SESSION_SECRET }), HttpError);
  assert.throws(() => createDb({ ...env, DB_API_URL: "http://api.fintria.com.br/admin" }), HttpError);
  assert.throws(() => createDb({ ...env, DB_API_URL: "https://user:pw@api.fintria.com.br" }), HttpError);
  assert.doesNotThrow(() => createDb({ ...env, DB_API_URL: "http://127.0.0.1:3000", DB_ALLOW_LOCAL_HTTP: "true" }));
});

test("chamada leva JWT curto com o papel certo e perfil adm_api", async () => {
  let pedido;
  const db = createDb(env, { fetchImpl: async (url, init) => ((pedido = { url, init }), new Response("{}", { status: 200 })) });
  await db.gateway("login_lookup", { p_email: "a@b.co" });
  assert.equal(pedido.url, "https://api.fintria.com.br/admin/rpc/login_lookup");
  assert.equal(pedido.init.headers["Content-Profile"], "adm_api");
  const claims = JSON.parse(atob(pedido.init.headers.Authorization.split(".")[1].replaceAll("-", "+").replaceAll("_", "/")));
  assert.equal(claims.role, "adm_identity_gateway");
  assert.equal(claims.aud, "fintria-admin-postgrest");
  assert.ok(claims.exp - claims.iat <= 60);
  const exp = Date.now() + 20000;
  await db.actor({ userId: "u", sessionId: "s", exp })("get_identity");
  const c2 = JSON.parse(atob(pedido.init.headers.Authorization.split(".")[1].replaceAll("-", "+").replaceAll("_", "/")));
  assert.equal(c2.role, "adm_authenticated");
  assert.equal(c2.sid, "s");
  assert.ok(c2.exp <= Math.floor(exp / 1000));
});

test("erros do banco viram mensagens seguras", async () => {
  const chamar = (status, body) => createDb(env, { fetchImpl: resposta(status, body) }).gateway("x");
  await assert.rejects(chamar(409, { code: "PT409", message: "Já existe um usuário com este e-mail." }), { status: 409, message: "Já existe um usuário com este e-mail." });
  await assert.rejects(chamar(400, { code: "PT400", message: "Confira o nome e o e-mail." }), { status: 400 });
  await assert.rejects(chamar(400, { code: "22P02", message: "invalid input syntax for type uuid" }), { status: 503, message: "Banco de dados indisponível." });
  await assert.rejects(chamar(500, { code: "XX000", message: "detalhe interno" }), { status: 503 });
  await assert.rejects(chamar(401, { code: "PGRST301", message: "JWT expired" }), { status: 401, message: "Sessão expirada. Entre novamente." });
  await assert.rejects(createDb(env, { fetchImpl: async () => { throw new Error("rede"); } }).gateway("x"), { status: 503 });
});

test("gravações exigem POST, mesma origem e JSON", async () => {
  const req = (init) => new Request("https://admin.fintria.com.br/api/users", { method: "POST", ...init });
  await assert.rejects(readWrite(req({ headers: { "Content-Type": "application/json" }, body: "{}" })), { status: 403 });
  await assert.rejects(readWrite(req({ headers: { Origin: "https://admin.fintria.com.br", "Content-Type": "text/plain" }, body: "{}" })), { status: 415 });
  await assert.rejects(readWrite(req({ headers: { Origin: "https://admin.fintria.com.br", "Content-Type": "application/json" }, body: "[1]" })), { status: 400 });
  await assert.rejects(readWrite(req({ headers: { Origin: "https://admin.fintria.com.br", "Content-Type": "application/json" }, body: "x".repeat(9000) })), { status: 413 });
  assert.deepEqual(await readWrite(req({ headers: { Origin: "https://admin.fintria.com.br", "Content-Type": "application/json" }, body: '{"a":1}' })), { a: 1 });
});

test("APIs exigem sessão", async () => {
  const routes = createRoutes({ env, fetchImpl: resposta(500) });
  for (const p of ["/api/users", "/api/auth"]) assert.equal((await routes(new Request("https://admin.fintria.com.br" + p))).status, 401, p);
  assert.equal(await routes(new Request("https://admin.fintria.com.br/api/nada")), null);
});

test("regras de senha", () => {
  assert.equal(validarSenha("Abcdefgh12"), null);
  assert.ok(validarSenha("Abc12"));
  assert.ok(validarSenha("somenteletras"));
  assert.ok(validarSenha("1234567890"));
  assert.ok(validarSenha("a1" + "é".repeat(40)));
});
