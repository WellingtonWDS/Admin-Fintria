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
