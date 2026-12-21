// Migração 045: progresso da trilha da Central de Soluções guardado por pessoa.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";

let db, server, admin, ana;

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
  const env = { AUTH_SESSION_SECRET: randomBytes(32).toString("hex"), DB_API_URL: db.apiUrl, DB_JWT_SECRET: db.jwtSecret, DB_ALLOW_LOCAL_HTTP: "true" };
  server = createDevServer({ env });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  env.APP_ORIGIN = base;
  admin = client(base);
  assert.equal((await admin.login("admin@teste.local", "SenhaAdmin123")).status, 200);
  const r = await admin.request("/api/users", { action: "create", name: "Ana", email: "ana@teste.local", password: "Provisoria123", modules: [{ key: "tarefas", access: "write" }] });
  assert.equal(r.status, 201, r.text);
  ana = client(base);
  assert.equal((await ana.login("ana@teste.local", "Provisoria123")).status, 200);
});
after(() => {
  server?.close();
  db?.stop();
});

test("trilha: marcar, desmarcar e cada pessoa vê só a sua", async () => {
  assert.deepEqual((await ana.request("/api/account?view=help")).data.steps, []);
  assert.deepEqual((await ana.request("/api/account", { action: "helpStep", step: "senha", done: true })).data.steps, ["senha"]);
  assert.deepEqual((await ana.request("/api/account", { action: "helpStep", step: "inicio", done: true })).data.steps, ["inicio", "senha"]);
  // Repetir não duplica.
  assert.deepEqual((await ana.request("/api/account", { action: "helpStep", step: "senha", done: true })).data.steps, ["inicio", "senha"]);
  assert.deepEqual((await ana.request("/api/account", { action: "helpStep", step: "senha", done: false })).data.steps, ["inicio"]);
  assert.deepEqual((await admin.request("/api/account?view=help")).data.steps, []);
  assert.deepEqual((await ana.request("/api/account?view=help")).data.steps, ["inicio"]);
});

test("trilha: passo inválido é recusado", async () => {
  for (const body of [{ step: "Senha!", done: true }, { step: "senha", done: "sim" }, { step: "x".repeat(41), done: true }])
    assert.equal((await ana.request("/api/account", { action: "helpStep", ...body })).status, 400);
});
