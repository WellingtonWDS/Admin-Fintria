// Tempo mais fácil: lançamento rápido ("Quanto levou?") e resumo de horas (dia e semana).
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
const rapido = (c, body) => c.request("/api/time", { action: "quick", ...body });
const minutos = (e) => Math.round((Date.parse(e.endedAt) - Date.parse(e.startedAt)) / 60000);

describe("tempo mais fácil", () => {
  let op, opId, gestor, leitor, aId, bId;

  test("preparação", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)011_tempo_facil(,|$)/);
    ({ c: op, id: opId } = await usuario("op@teste.local", [{ key: "tarefas", access: "write" }], { role: "operador", scope: "linked", monthlyHours: 220 }));
    ({ c: gestor } = await usuario("gestor@teste.local", [{ key: "tarefas", access: "write" }], { role: "gestor", scope: "all", monthlyHours: 200 }));
    ({ c: leitor } = await usuario("leitor@teste.local", [{ key: "tarefas", access: "read" }]));
    const salvar = async (doc, nome, members) => {
      const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: doc, legalName: nome, status: "ativa", members } });
      assert.equal(r.status, 201, r.text);
      return r.data.company.id;
    };
    aId = await salvar("11.222.333/0001-81", "Alfa Ltda", [{ userId: opId, lead: true }]);
    bId = await salvar("11.444.777/0001-61", "Beta Ltda", []);
    const doc = { rotinas: [{ id: "banco", nome: "Conciliar banco", inicio: somarDias(hoje, -3), repeticao: { tipo: "diaria", diasUteis: false } }] };
    assert.equal((await op.request("/api/tasks", { action: "saveRoutines", company: aId, revision: null, doc })).status, 200);
  });

  test("lançamento rápido: termina agora, liga à tarefa e evita sobreposição", async () => {
    const r = await rapido(op, { company: aId, minutes: 15, routine: "banco", key: hoje });
    assert.equal(r.status, 201, r.text);
    assert.equal(minutos(r.data.entry), 15);
    assert.equal(r.data.entry.taskName, "Conciliar banco");
    assert.equal(r.data.entry.source, "manual");
    assert.ok(Date.now() - Date.parse(r.data.entry.endedAt) < 60000);
    // O segundo fica logo antes do primeiro, sem sobrepor.
    const r2 = await rapido(op, { company: aId, minutes: 30 });
    assert.equal(r2.status, 201, r2.text);
    assert.equal(minutos(r2.data.entry), 30);
    assert.ok(Date.parse(r2.data.entry.endedAt) <= Date.parse(r.data.entry.startedAt));
  });

  test("lançamento rápido: validações e permissões", async () => {
    assert.equal((await rapido(op, { company: aId, minutes: 0 })).status, 400);
    assert.equal((await rapido(op, { company: aId, minutes: 481 })).status, 400);
    assert.equal((await rapido(op, { company: aId, minutes: 10, routine: "banco" })).status, 400);
    assert.equal((await rapido(op, { company: aId, minutes: 10, routine: "nao-existe", key: hoje })).status, 404);
    assert.equal((await rapido(op, { company: bId, minutes: 10 })).status, 404); // empresa fora da equipe
    assert.equal((await rapido(leitor, { company: aId, minutes: 10 })).status, 403);
    // Com o cronômetro ligado, o tempo já está sendo contado.
    assert.equal((await op.request("/api/time", { action: "timer", op: "start", company: aId })).status, 200);
    assert.equal((await rapido(op, { company: aId, minutes: 10 })).status, 409);
  });

  test("resumo: horas de hoje e da semana, jornada e quem está com cronômetro", async () => {
    const r = await op.request("/api/time?view=overview");
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.today, hoje);
    assert.equal(r.data.canManage, false);
    assert.equal(r.data.people.length, 1);
    const eu = r.data.people[0];
    assert.equal(eu.me, true);
    assert.equal(eu.dailyHours, 8.8);
    assert.ok(eu.today >= 45 * 60 && eu.today < 47 * 60, String(eu.today));
    assert.ok(eu.week >= eu.today);
    assert.equal(eu.running.companyName, "Alfa Ltda");
    assert.equal(eu.running.paused, false);

    const g = await gestor.request("/api/time?view=overview");
    assert.equal(g.status, 200, g.text);
    assert.equal(g.data.canManage, true);
    assert.equal(g.data.people[0].me, true); // a própria pessoa primeiro
    const nomes = g.data.people.map((p) => p.name);
    assert.ok(nomes.includes("op") && nomes.includes("gestor"));
    assert.ok(!nomes.includes("leitor")); // sem perfil de equipe e sem horas
    assert.equal(g.data.people.find((p) => p.name === "gestor").dailyHours, 8);
    assert.equal((await op.request("/api/time", { action: "timer", op: "stop" })).status, 200);
  });
});

describe("fechar o dia", () => {
  let ana, anaId, cId;
  const ontem = somarDias(hoje, -1);

  test("preparação: empresa, rotina, compromisso e tarefa concluída ontem", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)012_fechar_dia(,|$)/);
    ({ c: ana, id: anaId } = await usuario("ana@teste.local", [{ key: "tarefas", access: "write" }, { key: "agenda", access: "write" }], { role: "operador", scope: "linked", monthlyHours: 200 }));
    const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: "04.252.011/0001-10", legalName: "Gama Ltda", status: "ativa", members: [{ userId: anaId, lead: true }] } });
    assert.equal(r.status, 201, r.text);
    cId = r.data.company.id;
    const doc = { rotinas: [{ id: "pagar", nome: "Contas a pagar", inicio: somarDias(hoje, -5), repeticao: { tipo: "diaria", diasUteis: false } }] };
    assert.equal((await ana.request("/api/tasks", { action: "saveRoutines", company: cId, revision: null, doc })).status, 200);
    const ev = await ana.request("/api/agenda", { action: "save", company: cId, event: { title: "Reunião com o cliente", date: ontem, startTime: "09:00", endTime: "10:00" } });
    assert.equal(ev.status, 201, ev.text);
    const t = await ana.request("/api/tasks", { action: "task", company: cId, routine: "pagar", key: ontem, op: "complete", value: {} });
    assert.equal(t.status, 200, t.text);
    db.psql(`UPDATE adm_private.task_records SET done_at = ('${ontem} 11:00'::timestamp AT TIME ZONE 'America/Sao_Paulo') WHERE company_id = '${cId}';`);
  });

  test("dia: compromissos, tarefas concluídas, empresas e jornada", async () => {
    const r = await ana.request(`/api/time?view=day&date=${ontem}`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.dailyHours, 8);
    assert.deepEqual(r.data.entries, []);
    assert.deepEqual(r.data.events.map((e) => [e.title, e.company, e.start.slice(11), e.end.slice(11)]), [["Reunião com o cliente", "Gama Ltda", "09:00", "10:00"]]);
    assert.deepEqual(r.data.tasks.map((t) => [t.name, t.doneAt.slice(11), t.hasTime]), [["Contas a pagar", "11:00", false]]);
    assert.deepEqual(r.data.companies.map((c) => c.name), ["Gama Ltda"]);
    assert.equal((await ana.request(`/api/time?view=day&date=${somarDias(hoje, 1)}`)).status, 400);
    assert.equal((await ana.request("/api/time?view=day&date=ontem")).status, 400);
  });

  test("lançar vários períodos: tudo ou nada, sem sobrepor, ligado à tarefa", async () => {
    const fill = (items) => ana.request("/api/time", { action: "fill", items });
    const reuniao = { company: cId, date: ontem, start: "09:00", end: "10:00", note: "Reunião com o cliente" };
    const tarefa = { company: cId, date: ontem, start: "10:45", end: "11:00", routine: "pagar", key: ontem };
    // O segundo sobrepõe o primeiro: nada é gravado.
    const ruim = await fill([reuniao, { ...reuniao, start: "09:30", end: "10:30" }]);
    assert.equal(ruim.status, 409, ruim.text);
    assert.match(ruim.data.error, /Período 2/);
    assert.equal((await ana.request(`/api/time?view=day&date=${ontem}`)).data.entries.length, 0);
    assert.equal((await fill([{ ...reuniao, end: "08:00" }])).status, 400);
    assert.equal((await fill([{ ...reuniao, company: "00000000-0000-4000-8000-000000000000" }])).status, 404);
    assert.equal((await fill([{ ...tarefa, routine: "nao-existe" }])).status, 404);
    assert.equal((await fill([])).status, 400);
    const ok = await fill([reuniao, tarefa]);
    assert.equal(ok.status, 201, ok.text);
    assert.equal(ok.data.count, 2);
    const r = await ana.request(`/api/time?view=day&date=${ontem}`);
    assert.deepEqual(r.data.entries.map((e) => [e.start.slice(11), e.end.slice(11), e.note, e.taskName]), [
      ["09:00", "10:00", "Reunião com o cliente", null],
      ["10:45", "11:00", "Fechar o dia", "Contas a pagar"],
    ]);
    assert.equal(r.data.tasks[0].hasTime, true);
  });
});
