// Cronômetro, registros de tempo e painel contra PostgreSQL + PostgREST reais.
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
const ontem = somarDias(hoje, -5); // longe da sessão "esquecida" do teste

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
  const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: doc, legalName: nome, status: "ativa", members } });
  assert.equal(r.status, 201, r.text);
  return r.data.company.id;
}
const timer = (c, op, extra = {}) => c.request("/api/time", { action: "timer", op, ...extra });
const lancar = (c, company, entry, extra = {}) => c.request("/api/time", { action: "save", company, entry, ...extra });

describe("tempo", () => {
  let op, opId, gestor, gestorId, outro, aId, bId;

  test("migração e situação inicial", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)005_tempo(,|$)/);
    ({ c: op, id: opId } = await usuario("op@teste.local", [{ key: "tarefas", access: "write" }], { role: "operador", scope: "linked", monthlyHours: 220 }));
    ({ c: gestor, id: gestorId } = await usuario("gestor@teste.local", [{ key: "tarefas", access: "write" }], { role: "gestor", scope: "all", monthlyHours: 180 }));
    ({ c: outro } = await usuario("outro@teste.local", [{ key: "tarefas", access: "write" }], { role: "operador", scope: "all", monthlyHours: 180 }));
    aId = await empresa("11.222.333/0001-81", "Alfa Ltda", [{ userId: opId, lead: true }]);
    bId = await empresa("11.444.777/0001-61", "Beta Ltda");
    const r = await op.request("/api/time?view=current");
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.data.session, r.data.canManage, r.data.settings.maxHours, r.data.settings.startOnEnter], [null, false, 10, true]);
  });

  test("cronômetro: iniciar, pausar, retomar, trocar e finalizar", async () => {
    assert.equal((await timer(op, "pause")).status, 409);
    assert.equal((await timer(op, "start", { company: bId })).status, 404); // empresa fora do escopo
    const s = await timer(op, "start", { company: aId });
    assert.equal(s.status, 200, s.text);
    assert.equal(s.data.session.companyName, "Alfa Ltda");
    assert.equal((await timer(op, "start", { company: aId })).status, 409);
    assert.equal((await timer(op, "pause")).status, 200);
    assert.equal((await timer(op, "pause")).status, 409);
    const c = await op.request("/api/time?view=current&ping=1");
    assert.ok(c.data.session.pausedSince);
    assert.equal((await timer(op, "resume")).status, 200);
    assert.equal((await timer(op, "resume")).status, 409);
    // Tarefa inexistente
    assert.equal((await timer(op, "switch", { company: aId, routine: "nada", key: hoje })).status, 404);
    const st = await timer(op, "stop");
    assert.equal(st.status, 200, st.text);
    assert.equal(st.data.session, null);
    assert.equal(st.data.finished.pauses, 1);
    // Troca: fecha a anterior e abre outra.
    await timer(outro, "start", { company: aId });
    const t = await timer(outro, "switch", { company: bId });
    assert.equal(t.data.session.companyName, "Beta Ltda");
    assert.equal(db.psql(`SELECT count(*) FROM adm_private.time_sessions WHERE user_id = (SELECT id FROM adm_private.users WHERE email='outro@teste.local');`), "2");
    await timer(outro, "stop");
  });

  test("sessão esquecida é encerrada e sinalizada", async () => {
    await timer(op, "start", { company: aId });
    db.psql(`UPDATE adm_private.time_sessions SET started_at = now() - interval '30 hours', last_seen_at = now() - interval '25 hours' WHERE ended_at IS NULL;`);
    const c = await op.request("/api/time?view=current");
    assert.equal(c.data.session, null);
    assert.equal(c.data.toReview, 1);
    const linha = db.psql(`SELECT round(extract(epoch FROM ended_at - started_at) / 3600), review IS NOT NULL FROM adm_private.time_sessions WHERE review IS NOT NULL;`);
    assert.equal(linha, "5|t");
    const id = db.psql(`SELECT id FROM adm_private.time_sessions WHERE review IS NOT NULL;`);
    assert.equal((await outro.request("/api/time", { action: "reviewOk", id })).status, 404);
    const ok = await op.request("/api/time", { action: "reviewOk", id });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.data.entry.review, null);
    assert.equal(db.psql(`SELECT count(*) FROM adm_private.audit WHERE action = 'time.autoclose';`), "1");
  });

  test("lançamento manual, sobreposição, ajuste e exclusão", async () => {
    const e = { data: ontem, inicio: "08:00", fim: "12:00", pausas: 30, observacao: "Fechamento" };
    const r = await lancar(op, aId, e);
    assert.equal(r.status, 201, r.text);
    assert.deepEqual([r.data.entry.seconds, r.data.entry.source], [3.5 * 3600, "manual"]);
    assert.equal((await lancar(op, aId, { ...e, inicio: "11:00", fim: "13:00", pausas: 0 })).status, 409);
    assert.equal((await lancar(op, aId, { ...e, inicio: "13:00", fim: "13:00" })).status, 400);
    assert.equal((await lancar(op, aId, { ...e, pausas: 240 })).status, 400);
    assert.equal((await lancar(op, aId, { ...e, data: somarDias(hoje, 2) })).status, 400); // futuro
    assert.equal((await lancar(op, bId, { ...e, inicio: "14:00", fim: "15:00" })).status, 404);
    assert.equal((await lancar(op, aId, { ...e, inicio: "14:00", fim: "15:00" }, { user: gestorId })).status, 403);
    // Gestor lança para o operador
    const g = await lancar(gestor, aId, { ...e, inicio: "14:00", fim: "15:00", pausas: 0 }, { user: opId });
    assert.equal(g.status, 201, g.text);
    assert.equal(g.data.entry.userName, "op");
    // Ajuste (passa da meia-noite)
    const a = await op.request("/api/time", { action: "save", id: r.data.entry.id, company: aId, entry: { ...e, inicio: "22:00", fim: "01:00", pausas: 0 } });
    assert.equal(a.status, 200, a.text);
    assert.deepEqual([a.data.entry.seconds, a.data.entry.edited], [3 * 3600, true]);
    assert.equal((await outro.request("/api/time", { action: "delete", id: g.data.entry.id })).status, 404);
    assert.equal((await gestor.request("/api/time", { action: "delete", id: g.data.entry.id })).status, 200);
    assert.ok(Number(db.psql(`SELECT count(*) FROM adm_private.audit WHERE action IN ('time.create','time.update','time.delete');`)) >= 4);
  });

  test("relatório: escopo e totais", async () => {
    await timer(op, "start", { company: aId });
    const mine = await op.request(`/api/time?view=report&from=${somarDias(hoje, -6)}&to=${hoje}`);
    assert.equal(mine.status, 200, mine.text);
    assert.ok(mine.data.entries.every((x) => x.userName === "op"));
    assert.deepEqual(mine.data.people.map((p) => p.name), ["op"]);
    assert.equal(mine.data.summary.empresas[0].nome, "Alfa Ltda");
    const todos = await gestor.request(`/api/time?view=report&from=${somarDias(hoje, -6)}&to=${hoje}`);
    assert.ok(new Set(todos.data.entries.map((x) => x.userName)).size >= 2);
    assert.equal(todos.data.canManage, true);
    const so = await gestor.request(`/api/time?view=report&from=${somarDias(hoje, -6)}&to=${hoje}&user=${opId}`);
    assert.ok(so.data.entries.every((x) => x.userId === opId));
    assert.equal((await op.request(`/api/time?view=report&from=${hoje}&to=${somarDias(hoje, -1)}`)).status, 400);
    assert.equal((await op.request(`/api/time?view=report&from=2024-01-01&to=2026-01-01`)).status, 400);
    // Ajustar a sessão aberta não é permitido
    const aberta = (await op.request("/api/time?view=current")).data.session;
    assert.equal((await op.request("/api/time", { action: "save", id: aberta.id, company: aId, entry: { data: ontem, inicio: "08:00", fim: "09:00" } })).status, 409);
  });

  test("painel: tempo por empresa e quem está trabalhando", async () => {
    const s = await gestor.request("/api/tasks?view=summary");
    assert.equal(s.status, 200, s.text);
    const a = s.data.companies.find((c) => c.id === aId);
    assert.deepEqual(a.working, ["op"]);
    assert.ok(a.timeAvgMonth > 0);
    await timer(op, "stop");
  });

  test("configurações do cronômetro: só gestor", async () => {
    assert.equal((await op.request("/api/time", { action: "settings", maxHours: 8, startOnEnter: false, perTask: true })).status, 403);
    assert.equal((await gestor.request("/api/time", { action: "settings", maxHours: 30 })).status, 400);
    const r = await gestor.request("/api/time", { action: "settings", maxHours: 8, startOnEnter: false, perTask: true });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.data.settings.maxHours, r.data.settings.startOnEnter, r.data.settings.perTask], [8, false, true]);
  });
});
