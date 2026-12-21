// Setor das tarefas: cada um vê as do seu setor (perfil de acesso), as de todos os setores e as
// que estão com ele; administradores e gestores veem todas. Gravar não apaga as tarefas de outros setores.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil } from "../../assets/js/shared/tarefas.js";

let db, server, base, admin;
const hoje = hojeBrasil();

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
  server = createDevServer({ env: { AUTH_SESSION_SECRET: randomBytes(32).toString("hex"), DB_API_URL: db.apiUrl, DB_JWT_SECRET: db.jwtSecret, DB_ALLOW_LOCAL_HTTP: "true" } });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = client(base);
  assert.equal((await admin.login("admin@teste.local", "SenhaAdmin123")).status, 200);
});
after(() => {
  server?.close();
  db?.stop();
});

async function usuario(email, profileId, role) {
  const r = await admin.request("/api/users", { action: "create", name: email.split("@")[0], email, password: "Provisoria123", modules: [], profileId, team: { role, scope: "all", monthlyHours: 160 } });
  assert.equal(r.status, 201, r.text);
  const c = client(base);
  assert.equal((await c.login(email, "Provisoria123")).status, 200);
  return { c, id: r.data.user.id };
}
const rotina = (id, nome, extra = {}) => ({ id, nome, inicio: hoje, repeticao: { tipo: "unica" }, ...extra });
const nomes = (lista) => lista.map((r) => r.nome).sort();

test("setor das tarefas", async () => {
  const { profiles } = (await admin.request("/api/users")).data;
  const setor = (n) => profiles.find((p) => p.name === n).id;
  const [OP, COM] = [setor("Operação"), setor("Comercial")];
  // Todos os perfis passam a ter Tarefas; as tarefas padrão vão para a Operação.
  assert.ok(profiles.every((p) => p.modules.some((m) => m.key === "tarefas" && m.access === "write")));
  const cfg = (await admin.request("/api/tasks?view=config")).data;
  assert.ok(cfg.doc.modelos.every((m) => m.setor === OP));
  assert.equal(cfg.sectors.length, profiles.length);

  const { c: op, id: opId } = await usuario("op@teste.local", OP, "operador");
  const { c: com } = await usuario("com@teste.local", COM, "operador");
  const { c: gestor } = await usuario("gestor@teste.local", COM, "gestor");
  const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: "11.222.333/0001-81", legalName: "Fintria - Finanças Inteligentes Ltda", status: "ativa" } });
  const cId = r.data.company.id;

  const doc = { versao: 1, rotinas: [
    rotina("t-op", "Conciliar banco", { setor: OP }),
    rotina("t-com", "Ligar para leads", { setor: COM }),
    rotina("t-todos", "Reunião geral"),
    rotina("t-padrao", "Do padrão", { modelo: "conciliar-banco" }),
    rotina("t-meu", "Com o operador", { setor: COM, responsavel: opId }),
  ] };
  assert.equal((await admin.request("/api/tasks", { action: "saveRoutines", company: cId, revision: null, doc })).status, 200);

  const ver = async (c) => (await c.request(`/api/tasks?view=routines&company=${cId}`)).data;
  assert.deepEqual(nomes((await ver(op)).doc.rotinas), ["Com o operador", "Conciliar banco", "Do padrão", "Reunião geral"]);
  assert.deepEqual(nomes((await ver(com)).doc.rotinas), ["Com o operador", "Ligar para leads", "Reunião geral"]);
  assert.equal((await ver(gestor)).doc.rotinas.length, 5);
  assert.equal((await ver(com)).mySector, COM);
  assert.equal((await ver(com)).seesAllSectors, false);
  const dia = (await com.request(`/api/tasks?view=day&date=${hoje}&user=all`)).data.items.map((i) => i.nome).sort();
  assert.deepEqual(dia, ["Com o operador", "Ligar para leads", "Reunião geral"]);

  // Concluir tarefa de outro setor: não encontrada.
  assert.equal((await com.request("/api/tasks", { action: "task", company: cId, routine: "t-op", key: hoje, op: "complete" })).status, 404);
  assert.equal((await com.request("/api/tasks", { action: "task", company: cId, routine: "t-com", key: hoje, op: "complete" })).status, 200);

  // Salvar só o que vê não apaga as outras; cadastrar em outro setor é recusado.
  const v = await ver(com);
  const minhas = v.doc.rotinas.filter((x) => x.id !== "t-todos");
  assert.equal((await com.request("/api/tasks", { action: "saveRoutines", company: cId, revision: v.revision, doc: { versao: 1, rotinas: [...minhas, rotina("t-x", "Outro setor", { setor: OP })] } })).status, 403);
  const s = await com.request("/api/tasks", { action: "saveRoutines", company: cId, revision: v.revision, doc: { versao: 1, rotinas: [...minhas, rotina("t-novo", "Proposta X")] } });
  assert.equal(s.status, 200, s.text);
  assert.deepEqual(nomes((await ver(gestor)).doc.rotinas), ["Com o operador", "Conciliar banco", "Do padrão", "Ligar para leads", "Proposta X"]);
  assert.equal((await com.request("/api/tasks", { action: "addTask", company: cId, task: { nome: "Avulsa", inicio: hoje, repeticao: { tipo: "unica" }, setor: OP } })).status, 403);
  assert.equal((await com.request("/api/tasks", { action: "addTask", company: cId, task: { nome: "Avulsa", inicio: hoje, repeticao: { tipo: "unica" }, setor: COM } })).status, 201);

  // Tempo: não dá para registrar em tarefa de outro setor (cronômetro e "Quanto levou?").
  const quick = (routine) => com.request("/api/time", { action: "quick", company: cId, minutes: 5, routine, key: hoje });
  assert.equal((await quick("t-op")).status, 404);
  assert.equal((await quick("t-com")).status, 201);
  assert.equal((await com.request("/api/time", { action: "timer", op: "start", company: cId, routine: "t-op", key: hoje })).status, 404);
});
