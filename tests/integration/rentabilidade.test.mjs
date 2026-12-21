// Rentabilidade contra PostgreSQL + PostgREST reais: receita × gasto, valor do minuto,
// interruptores, avulsas, previsto × real, capacidade e permissões.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil } from "../../assets/js/shared/tarefas.js";
import { mesIso, somarMeses } from "../../assets/js/shared/rentabilidade.js";

let db, server, base, admin;
const SENHA = "Provisoria123";
const mes = somarMeses(mesIso(hojeBrasil()), -1); // mês fechado
const dia = (d) => `${mes.slice(0, 8)}${String(d).padStart(2, "0")}`;
// CNPJ válido a partir de 12 dígitos.
function cnpj(base) {
  const dv = (nums) => {
    const pesos = nums.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = nums.reduce((a, n, i) => a + n * pesos[i], 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const n = base.split("").map(Number);
  n.push(dv(n));
  n.push(dv(n));
  return n.join("");
}
const perto = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} ≠ ${b}`);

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
async function empresa(doc, nome, fee, status = "ativa") {
  const r = await admin.request("/api/companies", {
    action: "save",
    id: null,
    revision: null,
    company: { ...empresaVazia(), document: doc, legalName: nome, status, fees: [{ startsOn: mes.slice(0, 7), amount: fee }] },
  });
  assert.equal(r.status, 201, r.text);
  return r.data.company.id;
}
const lancar = (c, company, data, inicio, fim, extra = {}) => c.request("/api/time", { action: "save", company, entry: { data, inicio, fim, pausas: 0 }, ...extra });
const ver = (c, q = "") => c.request(`/api/profit?month=${mes.slice(0, 7)}${q}`);

describe("rentabilidade", () => {
  let op, opId, leitor, leitorId, editor, aId, bId, cId;

  test("migração e permissões", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)006_rentabilidade(,|$)/);
    const me = (await admin.request("/api/auth")).data.user;
    assert.equal(me.modules.find((m) => m.key === "rentabilidade").available, true);
    ({ c: op, id: opId } = await usuario("op@teste.local", [{ key: "tarefas", access: "write" }], { role: "operador", scope: "all", monthlyHours: 100 }));
    ({ c: leitor, id: leitorId } = await usuario("leitor@teste.local", [{ key: "rentabilidade", access: "read" }]));
    ({ c: editor } = await usuario("editor@teste.local", [{ key: "rentabilidade", access: "write" }]));
    assert.equal((await ver(op)).status, 403);
    assert.equal((await ver(leitor)).status, 200);
    assert.equal((await leitor.request("/api/profit", { action: "month", month: mes, source: "informado", amount: 1 })).status, 403);
  });

  test("receita × gasto, valor do minuto e interruptores", async () => {
    aId = await empresa("11.222.333/0001-81", "Alfa Ltda", 1000);
    bId = await empresa("11.444.777/0001-61", "Beta Ltda", 500);
    cId = await empresa(cnpj("459974180001"), "Gama Ltda", 300, "suspensa");
    assert.equal((await lancar(op, aId, dia(10), "08:00", "10:00")).status, 201);
    assert.equal((await lancar(op, bId, dia(10), "10:00", "11:00")).status, 201);
    assert.equal((await lancar(admin, aId, dia(11), "08:00", "09:00")).status, 201);
    assert.equal((await lancar(admin, cId, dia(12), "08:00", "08:30")).status, 201);

    // Sem registro do mês: gasto = custo mensal do Custo da hora.
    let r = await ver(editor);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.result.gasto.origem, "custos");
    assert.equal(r.data.result.gasto.valor, 0); // custos do modelo inicial estão zerados

    assert.equal((await editor.request("/api/profit", { action: "month", month: mes, source: "informado" })).status, 400);
    assert.equal((await editor.request("/api/profit", { action: "month", month: mes, source: "informado", amount: 3000, notes: "Folha + estrutura" })).status, 200);
    r = (await ver(editor)).data.result;
    const imp = r.impostoPct / 100;
    assert.equal(r.gasto.origem, "informado");
    assert.deepEqual([r.minutos, r.receita], [180, 1500]); // sem admin e sem suspensas
    perto(r.valorMinuto, 3000 / 180, "valor do minuto");
    const a = r.empresas.find((e) => e.id === aId);
    perto(a.gasto, 2000, "gasto A");
    perto(a.resultado, 1000 - 1000 * imp - 2000, "resultado A");
    perto(r.resultado, 1500 - 1500 * imp - 3000, "resultado do mês");
    assert.equal(r.empresas.some((e) => e.id === cId), false);

    const comAdmin = (await ver(editor, "&admin=1")).data.result;
    assert.equal(comAdmin.minutos, 240);
    perto(comAdmin.empresas.find((e) => e.id === aId).gasto, 3000 * (180 / 240), "gasto A com admin");
    const todas = (await ver(editor, "&admin=1&inactive=1")).data.result;
    assert.deepEqual([todas.minutos, todas.receita], [270, 1800]);
  });

  test("avulsas, previsto × real e empresa sem trabalho", async () => {
    const x = await editor.request("/api/profit", { action: "extraAdd", company: bId, month: mes, description: "Abertura de filial", amount: 200 });
    assert.equal(x.status, 201, x.text);
    assert.equal((await editor.request("/api/profit", { action: "extraAdd", company: bId, month: mes, description: "", amount: 10 })).status, 400);
    assert.equal((await editor.request("/api/profit", { action: "planned", company: aId, minutes: 150 })).status, 200);
    const dId = await empresa(cnpj("069905900001"), "Delta Ltda", 800);
    let r = (await ver(editor)).data.result;
    const b = r.empresas.find((e) => e.id === bId);
    assert.deepEqual([b.mensalidade, b.receita, b.avulsas.length], [500, 700, 1]);
    const a = r.empresas.find((e) => e.id === aId);
    assert.deepEqual([a.previsto, a.minutos, a.realPct, a.previstoManual], [150, 120, 80, true]);
    const d = r.empresas.find((e) => e.id === dId);
    assert.deepEqual([d.semTrabalho, d.gasto], [true, 0]);
    assert.equal((await editor.request("/api/profit", { action: "extraDelete", id: x.data.extra.id })).status, 200);
    assert.equal((await editor.request("/api/profit", { action: "planned", company: aId, minutes: null })).status, 200);
    r = (await ver(editor)).data.result;
    assert.equal(r.empresas.find((e) => e.id === bId).receita, 500);
    assert.equal(r.empresas.find((e) => e.id === aId).previsto, null);
    assert.ok(Number(db.psql("SELECT count(*) FROM adm_private.audit WHERE action LIKE 'profit.%';")) >= 5);
  });

  test("capacidade, tendência e projeção", async () => {
    const d = (await ver(editor)).data;
    const cap = d.result.capacidade;
    const p = cap.equipe.find((x) => x.id === opId);
    assert.deepEqual([p.carga, p.horas], [100, 3]);
    perto(p.ocupacaoPct, 3, "ocupação");
    assert.equal(cap.fora.length, 0);
    // Com as horas do admin, quem apontou sem perfil de equipe aparece à parte.
    assert.ok((await ver(editor, "&admin=1")).data.result.capacidade.fora.some((x) => x.nome === "Admin Teste"));
    assert.equal(d.trend.serie.length, 12);
    assert.equal(d.trend.serie.at(-1).mes, mes);
    assert.equal(d.trend.projecao.length, 3);
    assert.equal(d.trend.projecao[0].mes, somarMeses(mes, 1));
    assert.equal((await editor.request("/api/profit?month=2026-13")).status, 400);
  });

  test("capacidade da equipe: disponível, prevista, ausências e simulação (Fase 17)", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',') FROM adm_private.schema_migrations;"), /037_capacidade/);
    const verCap = (c) => c.request(`/api/profit?view=capacity&month=${mes.slice(0, 7)}`);
    assert.equal((await verCap(op)).status, 403);
    // Em Tarefas (migração 042): o gestor de Tarefas vê e cadastra férias, mesmo sem a Rentabilidade.
    const { c: gestorT } = await usuario("gestor.tarefas@teste.local", [{ key: "tarefas", access: "write" }], { role: "gestor", scope: "all", monthlyHours: 160, countsHours: false });
    const g = await verCap(gestorT);
    assert.equal(g.status, 200, g.text);
    assert.equal(g.data.canEdit, true);
    const r0 = await verCap(leitor);
    assert.equal(r0.status, 200, r0.text);
    assert.equal(r0.data.canEdit, false);
    const antes = r0.data.capacity.equipe.find((x) => x.id === opId);
    assert.equal(antes.carga, 100);
    perto(antes.real, 3, "real");
    assert.equal(r0.data.capacity.equipe.some((x) => x.nome === "Admin Teste"), false);

    // Empresa com o operador como responsável principal e 10h previstas.
    const e = await admin.request("/api/companies", {
      action: "save",
      id: null,
      revision: null,
      company: { ...empresaVazia(), document: cnpj("112223330002"), legalName: "Épsilon Ltda", status: "ativa", members: [{ userId: opId, lead: true }] },
    });
    assert.equal(e.status, 201, e.text);
    assert.equal((await editor.request("/api/profit", { action: "planned", company: e.data.company.id, minutes: 600 })).status, 200);

    // Férias: leitor não pode; pessoa fora da equipe e datas invertidas são recusadas.
    const ferias = { action: "absenceSave", user: opId, kind: "ferias", from: dia(9), to: dia(15), note: "Viagem" };
    assert.equal((await leitor.request("/api/profit", ferias)).status, 403);
    assert.equal((await editor.request("/api/profit", { ...ferias, user: leitorId })).status, 404);
    assert.equal((await editor.request("/api/profit", { ...ferias, to: dia(1) })).status, 400);
    const s = await editor.request("/api/profit", ferias);
    assert.equal(s.status, 201, s.text);

    const d = (await verCap(editor)).data;
    assert.equal(d.canEdit, true);
    assert.equal(d.absences.length, 1);
    const p = d.capacity.equipe.find((x) => x.id === opId);
    assert.ok(p.diasAusente >= 4, `dias ausente: ${p.diasAusente}`);
    perto(p.disponivel, antes.disponivel - p.horaDia * p.diasAusente, "disponível com férias");
    perto(p.previsto, 10, "prevista");
    assert.deepEqual(p.empresas.map((x) => x.nome), ["Épsilon Ltda"]);

    assert.equal((await editor.request("/api/profit", { action: "absenceDelete", id: s.data.id })).status, 200);
    assert.equal((await verCap(editor)).data.absences.length, 0);
    assert.ok(Number(db.psql("SELECT count(*) FROM adm_private.audit WHERE action LIKE 'absence.%';")) >= 2);
  });
});
