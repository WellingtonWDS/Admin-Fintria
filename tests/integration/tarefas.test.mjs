// Módulo Tarefas (rotinas, ocorrências, configuração e checklist) contra PostgreSQL + PostgREST reais.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil, somarDias } from "../../assets/js/shared/tarefas.js";

let db, server, base, admin;
const SENHA = "Provisoria123";
const hoje = hojeBrasil();

before(async () => {
  db = await startDb({ adminEmail: "admin@teste.local", adminPassword: "SenhaAdmin123" });
  server = createDevServer({
    env: { AUTH_SESSION_SECRET: randomBytes(32).toString("hex"), DB_API_URL: db.apiUrl, DB_JWT_SECRET: db.jwtSecret, DB_ALLOW_LOCAL_HTTP: "true" },
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = client(base);
  assert.equal((await admin.login("admin@teste.local", "SenhaAdmin123")).status, 200);
});
after(() => {
  server?.close();
  db?.stop();
});

async function usuario(email, modules, team) {
  const r = await admin.request("/api/users", { action: "create", name: email.split("@")[0], email, password: SENHA, modules, ...(team ? { team } : {}) });
  assert.equal(r.status, 201, r.text);
  const c = client(base);
  assert.equal((await c.login(email, SENHA)).status, 200);
  return { c, id: r.data.user.id };
}
async function empresa(doc, nome, members = []) {
  const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: doc, legalName: nome, members } });
  assert.equal(r.status, 201, r.text);
  return r.data.company.id;
}
const tarefa = (c, company, routine, key, op, value = {}) => c.request("/api/tasks", { action: "task", company, routine, key, op, value });

describe("tarefas", () => {
  let op, opId, gestor, leitor, aId, bId, revA;

  test("migração: módulo disponível e configuração inicial", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)004_tarefas(,|$)/);
    const me = (await admin.request("/api/auth")).data.user;
    assert.equal(me.modules.find((m) => m.key === "tarefas").available, true);
    const r = await admin.request("/api/tasks?view=config");
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.doc.modelos.length, 9);
    assert.equal(r.data.doc.checklist.length, 6);
    assert.equal(r.data.canManage, true);
    assert.ok(r.data.holidays.some((f) => f.nome === "Natal"));
  });

  test("pessoas, empresas e checklist padrão na criação", async () => {
    ({ c: op, id: opId } = await usuario("op@teste.local", [{ key: "tarefas", access: "write" }], { role: "operador", scope: "linked", monthlyHours: 220 }));
    ({ c: gestor } = await usuario("gestor@teste.local", [{ key: "tarefas", access: "write" }], { role: "gestor", scope: "all", monthlyHours: 180 }));
    ({ c: leitor } = await usuario("leitor@teste.local", [{ key: "tarefas", access: "read" }], { role: "operador", scope: "all", monthlyHours: 180 }));
    aId = await empresa("11.222.333/0001-81", "Alfa Ltda", [{ userId: opId, lead: true }]);
    bId = await empresa("11.444.777/0001-61", "Beta Ltda");
    const r = await admin.request(`/api/tasks?view=day&company=${aId}&user=all`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.checklist.length, 6);
    assert.equal(r.data.checklist[0].nome, "Acesso ao sistema financeiro");
    assert.equal(r.data.checklist[0].prazo, somarDias(db.psql("SELECT current_date;"), 7));
  });

  test("escopo: operador vinculado só vê a própria empresa", async () => {
    const s = await op.request("/api/tasks?view=summary");
    assert.equal(s.status, 200, s.text);
    assert.deepEqual(s.data.companies.map((c) => c.name), ["Alfa Ltda"]);
    assert.equal(s.data.canManage, false);
    assert.equal((await op.request(`/api/tasks?view=routines&company=${bId}`)).status, 404);
    assert.equal((await gestor.request("/api/tasks?view=summary")).data.companies.length, 2);
    const sem = await admin.request("/api/users", { action: "create", name: "sem", email: "sem@teste.local", password: SENHA, modules: [{ key: "empresas", access: "write" }] });
    assert.equal(sem.status, 201);
    const c = client(base);
    await c.login("sem@teste.local", SENHA);
    assert.equal((await c.request("/api/tasks?view=summary")).status, 403);
  });

  test("rotinas: gravação com revisão e responsável", async () => {
    const r0 = await op.request(`/api/tasks?view=routines&company=${aId}`);
    assert.equal(r0.status, 200, r0.text);
    assert.deepEqual([r0.data.revision, r0.data.doc.rotinas.length, r0.data.templates.length], [0, 0, 9]);
    const doc = {
      rotinas: [
        { id: "diaria", nome: "Conciliar banco", prioridade: "alta", inicio: somarDias(hoje, -3), repeticao: { tipo: "diaria", diasUteis: false }, subitens: ["Extrato", "Saldo"] },
        { id: "outro", nome: "De outra pessoa", inicio: somarDias(hoje, -3), repeticao: { tipo: "diaria", diasUteis: false }, responsavel: "00000000-0000-4000-8000-000000000000" },
      ],
    };
    assert.equal((await op.request("/api/tasks", { action: "saveRoutines", company: aId, revision: null, doc })).status, 400); // responsável inexistente
    doc.rotinas[1].responsavel = null;
    doc.rotinas[1].ativa = false;
    const r1 = await op.request("/api/tasks", { action: "saveRoutines", company: aId, revision: null, doc });
    assert.equal(r1.status, 200, r1.text);
    revA = r1.data.revision;
    assert.equal(revA, 1);
    assert.equal((await op.request("/api/tasks", { action: "saveRoutines", company: aId, revision: null, doc })).status, 409);
    assert.equal((await op.request("/api/tasks", { action: "saveRoutines", company: bId, revision: null, doc })).status, 404);
    assert.equal((await leitor.request("/api/tasks", { action: "saveRoutines", company: aId, revision: revA, doc })).status, 403);
    const bad = await op.request("/api/tasks", { action: "saveRoutines", company: aId, revision: revA, doc: { rotinas: [{ id: "x", nome: "x", inicio: "2026-13-01", repeticao: { tipo: "diaria" } }] } });
    assert.equal(bad.status, 400);
  });

  test("minhas tarefas: atrasadas, concluir, reabrir, mover", async () => {
    let d = await op.request("/api/tasks?view=day");
    assert.equal(d.status, 200, d.text);
    assert.deepEqual(d.data.items.map((i) => [i.chave, i.situacao]), [
      [somarDias(hoje, -3), "atrasada"],
      [somarDias(hoje, -2), "atrasada"],
      [somarDias(hoje, -1), "atrasada"],
      [hoje, "hoje"],
    ]);
    assert.equal((await admin.request("/api/tasks?view=day")).data.items.length, 0); // admin não é responsável
    assert.equal((await admin.request("/api/tasks?view=day&user=all")).data.items.length, 4);

    const c = await tarefa(op, aId, "diaria", hoje, "complete", { checks: [0, 1, 0, 99] });
    assert.equal(c.status, 200, c.text);
    assert.deepEqual([c.data.record.b, c.data.record.x], ["op", [0, 1]]);
    assert.equal((await tarefa(op, aId, "diaria", hoje, "reopen", { reason: "Faltou o saldo" })).status, 200);
    assert.equal((await tarefa(op, aId, "diaria", hoje, "reopen")).status, 409);
    assert.equal(db.psql(`SELECT reason FROM adm_private.task_reopens;`), "Faltou o saldo");
    assert.equal((await tarefa(op, aId, "diaria", somarDias(hoje, -3), "move", { to: somarDias(hoje, 1) })).status, 200);
    assert.equal((await tarefa(op, aId, "diaria", somarDias(hoje, -10), "complete")).status, 400); // antes do início
    assert.equal((await tarefa(op, aId, "nada", hoje, "complete")).status, 404);
    assert.equal((await tarefa(op, bId, "diaria", hoje, "complete")).status, 404);
    assert.equal((await tarefa(leitor, aId, "diaria", hoje, "complete")).status, 403);
    assert.equal((await tarefa(op, aId, "diaria", hoje, "voar")).status, 400);

    d = await op.request("/api/tasks?view=day");
    assert.deepEqual(d.data.items.map((i) => [i.chave, i.situacao, i.reaberturas]), [
      [somarDias(hoje, -2), "atrasada", 0],
      [somarDias(hoje, -1), "atrasada", 0],
      [hoje, "hoje", 1],
    ]);
    const amanha = await op.request(`/api/tasks?view=day&date=${somarDias(hoje, 1)}`);
    assert.ok(amanha.data.items.some((i) => i.chave === somarDias(hoje, -3) && i.movida));

    const m = await op.request("/api/tasks", { action: "completeMany", items: d.data.items.map((i) => ({ company: i.empresaId, routine: i.rotinaId, key: i.chave })) });
    assert.equal(m.status, 200, m.text);
    assert.equal(m.data.completed, 3);
    d = await op.request("/api/tasks?view=day");
    assert.deepEqual(d.data.items.map((i) => i.situacao), ["feita"]);
    const s = await op.request("/api/tasks?view=summary");
    assert.deepEqual([s.data.companies[0].today, s.data.companies[0].doneToday, s.data.companies[0].overdue], [0, 1, 0]);
  });

  test("diárias não ficam atrasadas (configuração)", async () => {
    const cfg = (await gestor.request("/api/tasks?view=config")).data;
    assert.equal((await op.request("/api/tasks", { action: "saveConfig", revision: cfg.revision, doc: cfg.doc })).status, 403);
    assert.equal((await gestor.request("/api/tasks", { action: "saveConfig", revision: cfg.revision + 1, doc: cfg.doc })).status, 409);
    assert.equal((await gestor.request("/api/tasks", { action: "saveConfig", revision: cfg.revision, doc: { ...cfg.doc, diasAtraso: 0 } })).status, 400);
    // Reabre uma atrasada; com a regra ligada ela some da lista.
    assert.equal((await tarefa(op, aId, "diaria", somarDias(hoje, -1), "reopen")).status, 200);
    assert.equal((await op.request("/api/tasks?view=day")).data.items.filter((i) => i.situacao === "atrasada").length, 1);
    const r = await gestor.request("/api/tasks", { action: "saveConfig", revision: cfg.revision, doc: { ...cfg.doc, diariasNaoAtrasam: true, feriados: [{ data: hoje, nome: "Feriado local", anual: false }] } });
    assert.equal(r.status, 200, r.text);
    const d = await op.request("/api/tasks?view=day");
    assert.equal(d.data.items.filter((i) => i.situacao === "atrasada").length, 0);
    assert.equal(d.data.holiday, "Feriado local");
  });

  test("tarefa avulsa e calendário", async () => {
    const quando = somarDias(hoje, 5);
    const r = await op.request("/api/tasks", { action: "addTask", company: aId, task: { nome: "Ligar para o contador", inicio: quando, repeticao: { tipo: "unica" } } });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.data.revision, revA + 1);
    const cal = await op.request(`/api/tasks?view=calendar&month=${quando.slice(0, 7)}&company=${aId}&user=all`);
    assert.equal(cal.status, 200, cal.text);
    assert.ok(cal.data.items.some((i) => i.nome === "Ligar para o contador" && i.data === quando && i.avulsa));
    assert.equal(cal.data.to, somarDias(cal.data.from, 41));
    assert.equal((await op.request("/api/tasks?view=calendar&month=2026-13")).status, 400);
    // Quem estava com a tela de rotinas aberta recebe conflito.
    assert.equal((await op.request("/api/tasks", { action: "saveRoutines", company: aId, revision: revA, doc: { rotinas: [] } })).status, 409);
  });

  test("checklist: marcar, incluir, excluir e reaplicar o padrão", async () => {
    const lista = (await op.request(`/api/tasks?view=day&company=${aId}&user=all`)).data.checklist;
    const t = await op.request("/api/tasks", { action: "checklistToggle", company: aId, id: lista[0].id, done: true });
    assert.equal(t.status, 200, t.text);
    assert.equal(t.data.item.feitoPor, "op");
    const n = await op.request("/api/tasks", { action: "checklistSave", company: aId, item: { nome: "Planilha de saldos", link: "https://drive.google.com/x", responsavel: opId, prazo: hoje } });
    assert.equal(n.status, 201, n.text);
    assert.equal(n.data.item.posicao, 7);
    assert.equal((await op.request("/api/tasks", { action: "checklistSave", company: aId, item: { nome: "x", link: "ftp://a" } })).status, 400);
    const e = await op.request("/api/tasks", { action: "checklistSave", company: aId, id: n.data.item.id, item: { nome: "Planilha de saldos 2026", prazo: null } });
    assert.equal(e.status, 200, e.text);
    assert.equal(e.data.item.nome, "Planilha de saldos 2026");
    assert.equal((await op.request("/api/tasks", { action: "checklistDelete", company: aId, id: lista[1].id })).status, 200);
    assert.equal((await op.request("/api/tasks", { action: "checklistDelete", company: bId, id: lista[2].id })).status, 404);
    const a = await op.request("/api/tasks", { action: "checklistApply", company: aId });
    assert.equal(a.data.added, 1);
    assert.equal((await op.request("/api/tasks", { action: "checklistApply", company: aId })).data.added, 0);
    assert.equal((await leitor.request("/api/tasks", { action: "checklistToggle", company: aId, id: lista[0].id, done: false })).status, 403);
    assert.ok(Number(db.psql("SELECT count(*) FROM adm_private.audit WHERE action LIKE 'checklist.%';")) >= 4);
  });
});
