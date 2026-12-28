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

test("trilha da Fintria (048): só o administrador grava; cada perfil vê os seus itens", async () => {
  const vazio = (await admin.request("/api/account?view=onboarding")).data;
  assert.deepEqual(vazio.doc.itens, []);
  assert.ok(Array.isArray(vazio.profiles) && vazio.profiles.length > 0);
  const perfil = vazio.profiles[0].id;
  const doc = {
    itens: [
      { id: "manual", titulo: "Ler o manual", descricao: "", link: "https://exemplo.com/manual", perfis: [], perguntas: [{ pergunta: "Teste?", alternativas: ["Sim", "Não", "Talvez"], correta: 0 }] },
      { id: "restrito", titulo: "Só de um perfil", descricao: "", link: "", perfis: [perfil], perguntas: [] },
    ],
  };
  assert.equal((await ana.request("/api/account", { action: "onboardingSave", revision: vazio.revision, doc })).status, 403);
  const r = await admin.request("/api/account", { action: "onboardingSave", revision: vazio.revision, doc });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.revision, vazio.revision + 1);
  // Revisão antiga: conflito.
  assert.equal((await admin.request("/api/account", { action: "onboardingSave", revision: vazio.revision, doc })).status, 409);
  // Link que não é http(s) é recusado.
  const ruim = { itens: [{ ...doc.itens[0], link: "javascript:alert(1)" }] };
  assert.equal((await admin.request("/api/account", { action: "onboardingSave", revision: r.data.revision, doc: ruim })).status, 400);
  // Ana não tem perfil: vê só o item de todos, sem a lista de perfis.
  const daAna = (await ana.request("/api/account?view=onboarding")).data;
  assert.deepEqual(daAna.doc.itens.map((i) => i.id), ["manual"]);
  assert.equal(daAna.profiles, undefined);
  // O passo do item cabe na trilha (045).
  assert.deepEqual((await ana.request("/api/account", { action: "helpStep", step: "fintria-manual", done: true })).data.steps.includes("fintria-manual"), true);
});
