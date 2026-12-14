// Tempo real por serviço contra PostgreSQL + PostgREST reais: catálogo de serviços nas Tarefas,
// serviço guardado nas tarefas, tempo somado por serviço (herdando da tarefa padrão) e permissões.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { empresaVazia } from "../../assets/js/shared/empresas.js";
import { hojeBrasil } from "../../assets/js/shared/tarefas.js";
import { periodoPadrao } from "../../assets/js/shared/tempo-servico.js";

let db, server, base, admin;
const SENHA = "Provisoria123";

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

describe("tempo real por serviço", () => {
  test("catálogo nas tarefas, serviço nas tarefas e tempo somado por serviço", async () => {
    assert.match(db.psql("SELECT string_agg(version, ',' ORDER BY version) FROM adm_private.schema_migrations;"), /(^|,)015_tempo_servico(,|$)/);
    const { c: gestor, id: gestorId } = await usuario("gestor@teste.local", [{ key: "tarefas", access: "write" }], { role: "gestor", scope: "all", monthlyHours: 160 });
    const { c: preco } = await usuario("preco@teste.local", [{ key: "precificacao", access: "read" }]);

    // Tabela modelo (criada pela migração 002): serviços e planos.
    const [tabela] = (await admin.request("/api/pricing")).data.tables;
    const doc = (await admin.request(`/api/pricing?table=${tabela.id}`)).data.table.doc;
    const [s1, s2] = doc.servicos;
    const [p1, p2] = doc.planos;

    // Catálogo de serviços aparece para quem tem Tarefas (sem precisar da Precificação).
    const cfg = await gestor.request("/api/tasks?view=config");
    assert.equal(cfg.status, 200, cfg.text);
    assert.ok(cfg.data.services.some((s) => s.id === s1.id && s.nome === s1.nome));
    const cfgDoc = { ...cfg.data.doc, modelos: [{ id: "conciliar", nome: "Conciliar banco", servico: s1.id, prioridade: "media", repeticao: { tipo: "mensal", regraDia: "util", dia: 5 } }] };
    const salvo = await gestor.request("/api/tasks", { action: "saveConfig", revision: cfg.data.revision, doc: cfgDoc });
    assert.equal(salvo.status, 200, salvo.text);
    assert.equal((await gestor.request("/api/tasks", { action: "saveConfig", revision: salvo.data.revision, doc: { ...cfgDoc, modelos: [{ ...cfgDoc.modelos[0], servico: "Errado!" }] } })).status, 400);

    // Duas empresas, uma em cada plano.
    const empresa = async (docId, nome, plano) => {
      const r = await admin.request("/api/companies", { action: "save", id: null, revision: null, company: { ...empresaVazia(), document: docId, legalName: nome, status: "ativa", pricingTableId: tabela.id, pricingPlanId: plano.id } });
      assert.equal(r.status, 201, r.text);
      return r.data.company.id;
    };
    const aId = await empresa("11.222.333/0001-81", "Padaria Ltda", p1);
    const bId = await empresa("11.444.777/0001-61", "Clínica Ltda", p2);
    const inicio = hojeBrasil().slice(0, 8) + "01";
    const rotinas = (lista) => ({ rotinas: lista.map((r) => ({ prioridade: "media", inicio, repeticao: { tipo: "mensal", regraDia: "util", dia: 5 }, ...r })) });
    for (const [cid, lista] of [
      [aId, [{ id: "r1", nome: "Conciliar banco", modelo: "conciliar" }, { id: "r2", nome: "Pagar contas", servico: s2.id }, { id: "r3", nome: "Arquivar" }]],
      [bId, [{ id: "r1", nome: "Conciliação", modelo: "conciliar" }]],
    ]) {
      const r = await gestor.request("/api/tasks", { action: "saveRoutines", company: cid, revision: null, doc: rotinas(lista) });
      assert.equal(r.status, 200, r.text);
    }
    const rot = await gestor.request(`/api/tasks?view=routines&company=${aId}`);
    assert.equal(rot.data.doc.rotinas.find((r) => r.id === "r2").servico, s2.id);
    assert.equal(rot.data.doc.rotinas.find((r) => r.id === "r1").servico, null);
    assert.ok(rot.data.services.length >= 2);

    // Tempo registrado nos 3 meses completos anteriores (direto no banco).
    const { de } = periodoPadrao(hojeBrasil());
    const mes = (n) => { const [a, m] = de.split("-").map(Number); const d = new Date(Date.UTC(a, m - 1 + n, 10, 13)); return d.toISOString(); };
    const sessao = (cid, rotina, quando, minutos) =>
      db.psql(`INSERT INTO adm_private.time_sessions (user_id, company_id, routine_id, due_key, started_at, ended_at, source)
        VALUES ('${gestorId}', '${cid}', ${rotina ? `'${rotina}'` : "NULL"}, ${rotina ? `'${quando.slice(0, 10)}'` : "NULL"}, '${quando}', '${quando}'::timestamptz + interval '${minutos} minutes', 'manual');`);
    sessao(aId, "r1", mes(0), 60);
    sessao(aId, "r1", mes(1), 120);
    sessao(aId, "r2", mes(1), 30);
    sessao(aId, "r3", mes(1), 15);
    sessao(aId, null, mes(2), 45);
    sessao(bId, "r1", mes(2), 300);

    assert.equal((await gestor.request("/api/pricing?time=1")).status, 403);
    const r = await preco.request("/api/pricing?time=1");
    assert.equal(r.status, 200, r.text);
    const res = r.data.result;
    assert.equal(res.total, 570);
    assert.equal(res.comServico, 510);
    const conc = res.servicos.find((s) => s.id === s1.id);
    assert.equal(conc.nome, s1.nome);
    assert.deepEqual(conc.empresas.map((e) => [e.nome, e.meses, e.mediaMes, e.planId]), [["Clínica Ltda", 1, 300, p2.id], ["Padaria Ltda", 2, 90, p1.id]]);
    assert.equal(conc.mediaMes, 195);
    assert.equal(res.servicos.find((s) => s.id === s2.id).minutos, 30);
    assert.deepEqual(res.tarefasSemServico.map((x) => [x.empresa, x.tarefa, x.minutos]), [["Padaria Ltda", "Arquivar", 15]]);
    assert.deepEqual(res.foraDeTarefa.map((x) => [x.empresa, x.minutos]), [["Padaria Ltda", 45]]);

    // Período escolhido: só o primeiro mês.
    const so1 = await preco.request(`/api/pricing?time=1&from=${de}&to=${de}`);
    assert.equal(so1.data.result.total, 60);
    assert.equal((await preco.request(`/api/pricing?time=1&from=2026-13&to=2026-12`)).status, 400);
    assert.equal((await preco.request(`/api/pricing?time=1&from=2026-05&to=2026-01`)).status, 400);
    assert.equal((await preco.request(`/api/pricing?time=1&from=2020-01&to=2026-01`)).status, 400);
  });
});
