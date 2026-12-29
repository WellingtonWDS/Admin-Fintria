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

test("setor no checklist de implantação, nos pedidos de documento e a lista do mês", async () => {
  const { profiles } = (await admin.request("/api/users")).data;
  const setor = (n) => profiles.find((p) => p.name === n).id;
  const [OP, COM] = [setor("Operação"), setor("Comercial")];
  const { c: op } = await usuario("op2@teste.local", OP, "operador");
  const { c: com } = await usuario("com2@teste.local", COM, "operador");
  const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: "45.723.174/0001-10", legalName: "Mercado Modelo Ltda", status: "ativa" } });
  const cId = r.data.company.id;

  // Checklist padrão com setor: o item copiado para a empresa herda o setor.
  const cfg = (await admin.request("/api/tasks?view=config")).data;
  const doc = { ...cfg.doc, checklist: [{ id: "c-banco", nome: "Acesso ao banco", descricao: "", prazoDias: 3, setor: OP }, { id: "c-geral", nome: "Reunião de início", descricao: "", prazoDias: 3 }] };
  assert.equal((await admin.request("/api/tasks", { action: "saveConfig", revision: cfg.revision, doc })).status, 200);
  assert.equal((await admin.request("/api/tasks", { action: "checklistApply", company: cId })).status, 200);
  // Só os itens deste teste (a empresa nova já recebe o checklist padrão de antes).
  const meus = ["Acesso ao banco", "Reunião de início", "Proposta assinada"];
  const lista = async (c) => (await c.request(`/api/tasks?view=day&company=${cId}&date=${hoje}`)).data.checklist.filter((i) => meus.includes(i.nome));
  const todos = await lista(admin);
  assert.equal(todos.find((i) => i.nome === "Acesso ao banco").setor, OP);
  assert.deepEqual((await lista(com)).map((i) => i.nome), ["Reunião de início"]);
  assert.deepEqual((await lista(op)).map((i) => i.nome).sort(), ["Acesso ao banco", "Reunião de início"]);

  // Item de outro setor: não encontrado para concluir, editar ou excluir; não cadastra em outro setor.
  const banco = todos.find((i) => i.nome === "Acesso ao banco").id;
  assert.equal((await com.request("/api/tasks", { action: "checklistToggle", company: cId, id: banco, done: true })).status, 404);
  assert.equal((await com.request("/api/tasks", { action: "checklistDelete", company: cId, id: banco })).status, 404);
  assert.equal((await com.request("/api/tasks", { action: "checklistSave", company: cId, id: null, item: { nome: "X", setor: OP } })).status, 403);
  const novo = await com.request("/api/tasks", { action: "checklistSave", company: cId, id: null, item: { nome: "Proposta assinada", setor: COM } });
  assert.equal(novo.status, 201, novo.text);
  assert.equal(novo.data.item.setor, COM);
  assert.ok(!(await lista(op)).some((i) => i.nome === "Proposta assinada"));
  assert.equal((await op.request("/api/tasks", { action: "checklistToggle", company: cId, id: banco, done: true })).status, 200);

  // Responsável por item de outro setor: edita mantendo o setor do item, mas não passa para outro.
  const comId = db.psql("SELECT id FROM adm_private.users WHERE email = 'com2@teste.local';").trim();
  const meu = await admin.request("/api/tasks", { action: "checklistSave", company: cId, id: banco, item: { nome: "Acesso ao banco", responsavel: comId, setor: OP } });
  assert.equal(meu.status, 200, meu.text);
  assert.ok((await lista(com)).some((i) => i.id === banco), "o responsável vê o item");
  const ed = await com.request("/api/tasks", { action: "checklistSave", company: cId, id: banco, item: { nome: "Acesso ao banco (token)", responsavel: comId, setor: OP } });
  assert.equal(ed.status, 200, ed.text);
  assert.equal(ed.data.item.setor, OP);
  const fin = profiles.find((p) => p.id !== OP && p.id !== COM)?.id;
  if (fin) assert.equal((await com.request("/api/tasks", { action: "checklistSave", company: cId, id: banco, item: { nome: "X", responsavel: comId, setor: fin } })).status, 403);

  // Empresa cadastrada depois: o checklist já nasce com o setor do padrão.
  const outra = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: "11.444.777/0001-61", legalName: "Oficina Exemplo Ltda", status: "ativa" } });
  const itensOutra = (await admin.request(`/api/tasks?view=day&company=${outra.data.company.id}&date=${hoje}`)).data.checklist;
  assert.equal(itensOutra.find((i) => i.nome === "Acesso ao banco").setor, OP);

  // Pedido de documento segue o setor da tarefa.
  const rot = { versao: 1, rotinas: [{ id: "t-extrato", nome: "Conciliar banco", inicio: hoje, repeticao: { tipo: "unica" }, setor: OP }] };
  assert.equal((await admin.request("/api/tasks", { action: "saveRoutines", company: cId, revision: null, doc: rot })).status, 200);
  const pedido = db.psql(`INSERT INTO adm_private.doc_requests (company_id, routine_id, due_key, item, recipient) VALUES ('${cId}', 't-extrato', '${hoje}', 'Extrato', 'cliente@exemplo.test') RETURNING id;`).trim();
  assert.equal((await com.request("/api/tasks", { action: "docClose", id: pedido, received: true })).status, 404);
  assert.equal((await op.request("/api/tasks", { action: "docClose", id: pedido, received: true })).status, 200);

  // Lista do mês (Hoje › Este mês): do dia 1º ao último; mais de 31 dias é recusado.
  const m = hoje.slice(0, 7);
  const fim = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).toISOString().slice(0, 10);
  const mes = await op.request(`/api/tasks?view=day&date=${m}-01&to=${fim}&user=all`);
  assert.equal(mes.status, 200, mes.text);
  assert.equal(mes.data.to, fim);
  assert.ok(mes.data.items.some((i) => i.nome === "Conciliar banco" && i.data === hoje));
  assert.equal((await op.request(`/api/tasks?view=day&date=${m}-01&to=${m}-01&user=all`)).status, 200);
  const longe = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 5)).toISOString().slice(0, 10);
  assert.equal((await op.request(`/api/tasks?view=day&date=${m}-01&to=${longe}&user=all`)).status, 400);
});
