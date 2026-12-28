// Saúde do sistema (Fase 23): migrações aplicadas, fila de avisos e última execução dos fluxos do n8n.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { assinar } from "../../server/n8n.js";
import { MIGRACOES } from "../../server/migracoes.js";
import { client, startDb } from "../helpers/db-harness.mjs";

let db, server, base, admin, env;

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
  env = { AUTH_SESSION_SECRET: randomBytes(32).toString("hex"), DB_API_URL: db.apiUrl, DB_JWT_SECRET: db.jwtSecret, DB_ALLOW_LOCAL_HTTP: "true", N8N_SECRET: randomBytes(32).toString("hex") };
  server = createDevServer({ env });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = client(base);
  assert.equal((await admin.login("admin@teste.local", "SenhaAdmin123")).status, 200);
});
after(() => {
  server?.close();
  db?.stop();
});

async function n8n(body) {
  const texto = JSON.stringify(body);
  const r = await fetch(`${base}/api/n8n`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fintria-Signature": assinar(env.N8N_SECRET, texto, Math.floor(Date.now() / 1000)) }, body: texto });
  return { status: r.status, data: await r.json().catch(() => null) };
}

test("saúde: só administrador, com migrações e última execução dos fluxos", async () => {
  assert.equal((await client(base).request("/api/health")).status, 401);
  const r0 = await admin.request("/api/health");
  assert.equal(r0.status, 200, r0.text);
  assert.deepEqual(r0.data.expected, MIGRACOES);
  assert.deepEqual(r0.data.health.migrations, MIGRACOES, "o banco de teste tem todas as migrações");
  assert.deepEqual(r0.data.health.heartbeats, {});
  assert.equal(r0.data.health.outbox.stuck, 0);

  assert.equal((await n8n({ action: "flush" })).status, 200);
  assert.equal((await n8n({ action: "inexistente" })).status, 400);
  const hb = (await admin.request("/api/health")).data.health.heartbeats;
  assert.deepEqual(Object.keys(hb), ["flush"], "ação desconhecida não é registrada");

  const u = await admin.request("/api/users", { action: "create", name: "Ana", email: "ana@teste.local", password: "SenhaAna12345", modules: [] });
  assert.equal(u.status, 201, u.text);
  const ana = client(base);
  assert.equal((await ana.login("ana@teste.local", "SenhaAna12345")).status, 200);
  assert.equal((await ana.request("/api/health")).status, 403);
});
