// Base de Conhecimento (Fase 18): busca no Notion pelo servidor e link do procedimento nas tarefas.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil } from "../../assets/js/shared/tarefas.js";

let db, server, base, admin;
const chamadas = [];
const PROC = "https://www.notion.so/Emissao-de-Pro-Labore-abc";

// O Notion de mentira responde à busca; o resto (banco) segue normal.
const fetchFalso = async (url, init) => {
  if (String(url).startsWith("https://api.notion.com/")) {
    chamadas.push({ url: String(url), init });
    return new Response(JSON.stringify({ results: [
      { object: "page", url: PROC, last_edited_time: "2026-10-23T13:16:25.000Z", parent: { type: "page_id", page_id: "p" }, properties: { title: { type: "title", title: [{ plain_text: "Emissão de Pró-Labore" }] } } },
      { object: "page", url: "https://www.notion.so/Tarefa-velha", parent: { type: "database_id", database_id: "d" }, properties: { Tarefa: { type: "title", title: [{ plain_text: "Tarefa velha" }] } } },
    ] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  return fetch(url, init);
};

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
  const env = { AUTH_SESSION_SECRET: randomBytes(32).toString("hex"), DB_API_URL: db.apiUrl, DB_JWT_SECRET: db.jwtSecret, DB_ALLOW_LOCAL_HTTP: "true", NOTION_TOKEN: "ntn_teste" };
  server = createDevServer({ env, fetchImpl: fetchFalso });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = client(base);
  assert.equal((await admin.login("admin@teste.local", "SenhaAdmin123")).status, 200);
});
after(() => {
  server?.close();
  db?.stop();
});

test("busca na Base de Conhecimento", async () => {
  assert.equal((await client(base).request("/api/notion?q=pro")).status, 401);
  assert.deepEqual((await admin.request("/api/notion")).data, { configured: true, results: [] });
  assert.equal(chamadas.length, 0);
  assert.equal((await admin.request("/api/notion?q=a")).status, 400);
  const r = await admin.request("/api/notion?q=pró-labore");
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.data.results.map((x) => x.title), ["Emissão de Pró-Labore"]);
  assert.equal(chamadas[0].init.headers.Authorization, "Bearer ntn_teste");
  assert.equal(JSON.parse(chamadas[0].init.body).query, "pró-labore");
});

test("procedimento da tarefa padrão aparece na tarefa e no checklist da empresa", async () => {
  const hoje = hojeBrasil();
  const cfg = (await admin.request("/api/tasks?view=config")).data;
  const doc = { ...cfg.doc,
    modelos: [...cfg.doc.modelos, { id: "pro-labore", nome: "Pró-labore", repeticao: { tipo: "mensal", regraDia: "util", dia: 5 }, procedimento: PROC }],
    checklist: [{ id: "acesso-banco", nome: "Acesso ao banco", prazoDias: 3, procedimento: PROC }] };
  const s = await admin.request("/api/tasks", { action: "saveConfig", revision: cfg.revision, doc });
  assert.equal(s.status, 200, s.text);

  const c = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: "11.222.333/0001-81", legalName: "Empresa Exemplo Ltda", status: "ativa" } });
  const cId = c.data.company.id;
  const rotinas = { versao: 1, rotinas: [{ id: "r-pro", nome: "Pró-labore", modelo: "pro-labore", inicio: hoje, repeticao: { tipo: "unica" } }] };
  assert.equal((await admin.request("/api/tasks", { action: "saveRoutines", company: cId, revision: null, doc: rotinas })).status, 200);

  const dia = (await admin.request(`/api/tasks?view=day&company=${cId}&date=${hoje}&user=all`)).data;
  assert.equal(dia.items.find((i) => i.rotinaId === "r-pro").procedimento, PROC);
  assert.equal(dia.checklist.find((i) => i.templateId === "acesso-banco").procedimento, PROC);
});
