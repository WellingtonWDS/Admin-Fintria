// Módulo Precificação contra PostgreSQL + PostgREST reais: permissões, revisão, validação e histórico.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createDevServer } from "../../scripts/serve.js";
import { client, startDb } from "../helpers/db-harness.mjs";
import { calcularHora, validarCustos } from "../../assets/js/shared/precificacao.js";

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

async function usuario(email, modules) {
  const r = await admin.request("/api/users", { action: "create", name: email, email, password: SENHA, modules });
  assert.equal(r.status, 201, r.text);
  const c = client(base);
  assert.equal((await c.login(email, SENHA)).status, 200);
  return c;
}

describe("precificação", () => {
  let editor, leitor, propostas, sem, tabelaId;

  test("migração deixa o módulo disponível com custos e tabela modelo", async () => {
    const me = (await admin.request("/api/auth")).data.user;
    assert.equal(me.modules.find((m) => m.key === "precificacao").available, true);
    assert.equal(me.modules.find((m) => m.key === "propostas").available, true);
    const r = await admin.request("/api/pricing");
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.canEdit, true);
    assert.equal(r.data.costs.revision, 1);
    assert.equal(r.data.costs.doc.itens.length, 15);
    assert.equal(r.data.tables.length, 1);
    assert.deepEqual(r.data.tables[0].plans, ["Essencial", "Estratégico", "Executivo"]);
    tabelaId = r.data.tables[0].id;
    assert.match(db.psql("SELECT version FROM adm_private.schema_migrations ORDER BY 1;"), /^001_base\n002_precificacao/);
  });

  test("permissões: sem módulo, leitura, propostas e edição", async () => {
    editor = await usuario("editor@teste.local", [{ key: "precificacao", access: "write" }]);
    leitor = await usuario("leitor@teste.local", [{ key: "precificacao", access: "read" }]);
    propostas = await usuario("propostas@teste.local", [{ key: "propostas", access: "write" }]);
    sem = await usuario("sem@teste.local", [{ key: "tarefas", access: "write" }]);

    assert.equal((await sem.request("/api/pricing")).status, 403);
    assert.equal((await sem.request(`/api/pricing?table=${tabelaId}`)).status, 403);
    for (const c of [leitor, propostas]) {
      const r = await c.request("/api/pricing");
      assert.equal(r.status, 200);
      assert.equal(r.data.canEdit, false);
      assert.equal((await c.request(`/api/pricing?table=${tabelaId}`)).status, 200);
    }
    const custos = (await leitor.request("/api/pricing")).data.costs;
    const completo = (await editor.request("/api/pricing")).data.costs.doc;
    assert.equal((await leitor.request("/api/pricing", { action: "saveCosts", revision: custos.revision, doc: completo })).status, 403);
    assert.equal((await propostas.request("/api/pricing", { action: "saveCosts", revision: custos.revision, doc: completo })).status, 403);
    assert.equal((await editor.request("/api/pricing")).data.canEdit, true);
  });

  test("custos: salvar, conflito de revisão e validação", async () => {
    const atual = (await editor.request("/api/pricing")).data.costs;
    const doc = { ...atual.doc, itens: [{ id: "x", descricao: "Aluguel", categoria: "estrutura", valor: 1000.5 }], faturavelPct: 75 };
    const r = await editor.request("/api/pricing", { action: "saveCosts", revision: atual.revision, doc });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.revision, 2);
    const depois = (await admin.request("/api/pricing")).data.costs;
    assert.equal(depois.doc.itens[0].valor, 1000.5);
    assert.equal(depois.doc.faturavelPct, 75);
    assert.equal(depois.updatedBy, "editor@teste.local");
    // Quem só vê recebe os custos resumidos: sem itens (salários) nem margens, e o mesmo resultado.
    for (const c of [leitor, propostas]) {
      const resumido = (await c.request("/api/pricing")).data.costs.doc;
      assert.deepEqual(resumido.itens, []);
      assert.equal(resumido.margemLucroPct, 0);
      assert.ok(!JSON.stringify(resumido).includes("Aluguel"));
      assert.equal(resumido.resumo.horaVenda, calcularHora(validarCustos(depois.doc)).horaVenda);
      assert.equal((await c.request("/api/pricing", { action: "saveCosts", revision: 2, doc: resumido })).status, 400);
    }
    // Outra pessoa com a versão antiga.
    assert.equal((await admin.request("/api/pricing", { action: "saveCosts", revision: atual.revision, doc })).status, 409);
    const invalido = await editor.request("/api/pricing", { action: "saveCosts", revision: 2, doc: { ...doc, faturavelPct: 0 } });
    assert.equal(invalido.status, 400);
    assert.match(invalido.data.error, /Horas faturáveis/);
    assert.equal((await editor.request("/api/pricing", { action: "saveCosts", revision: 2, doc: { ...doc, itens: [{ id: "x", descricao: "A", categoria: "nada", valor: 1 }] } })).status, 400);
  });

  test("tabelas: criar, editar, nome repetido, conflito e histórico", async () => {
    const modelo = (await editor.request(`/api/pricing?table=${tabelaId}`)).data.table;
    const doc = structuredClone(modelo.doc);
    doc.criterios.push({ id: "conv", pergunta: "Recebe convênios públicos?", ajuda: "", tipo: "simnao", planos: [], opcoes: [{ id: "sim", rotulo: "Sim", minutos: 60, valor: 250 }, { id: "nao", rotulo: "Não", minutos: 0, valor: 0 }] });
    const criada = await editor.request("/api/pricing", { action: "saveTable", id: null, name: "BPO — Entidades e Associações", active: true, doc });
    assert.equal(criada.status, 201, criada.text);
    const id = criada.data.table.id;
    assert.equal(criada.data.table.doc.criterios[0].opcoes[0].valor, 250);
    assert.equal((await editor.request("/api/pricing", { action: "saveTable", id: null, name: "bpo — entidades e associações", doc })).status, 409);

    doc.planos[0].servicos[0].minutos = 180;
    const salva = await editor.request("/api/pricing", { action: "saveTable", id, revision: 1, name: "BPO — Entidades e Associações", active: false, doc });
    assert.equal(salva.status, 200, salva.text);
    assert.equal(salva.data.table.revision, 2);
    assert.equal(salva.data.table.active, false);
    assert.equal((await editor.request("/api/pricing", { action: "saveTable", id, revision: 1, name: "X", doc })).status, 409);
    const ruim = structuredClone(doc);
    ruim.planos[0].servicos.push({ servicoId: "nao-existe", minutos: 10 });
    assert.equal((await editor.request("/api/pricing", { action: "saveTable", id, revision: 2, name: "X", doc: ruim })).status, 400);
    assert.equal((await leitor.request("/api/pricing", { action: "saveTable", id, revision: 2, name: "X", doc })).status, 403);

    const hist = await leitor.request(`/api/pricing?history=${id}`);
    assert.equal(hist.status, 200);
    assert.deepEqual(hist.data.history.map((v) => v.revision), [2, 1]);
    assert.equal(hist.data.history[0].changedBy, "editor@teste.local");
    const histCustos = await leitor.request("/api/pricing?history=costs");
    assert.deepEqual(histCustos.data.history.map((v) => v.revision), [2, 1]);
    const lista = (await admin.request("/api/pricing")).data.tables;
    assert.deepEqual(lista.map((t) => [t.name, t.active]), [["BPO Financeiro — modelo", true], ["BPO — Entidades e Associações", false]]);
  });

  test("identificadores inválidos e corpo grande são recusados", async () => {
    assert.equal((await editor.request("/api/pricing?table=abc")).status, 400);
    assert.equal((await editor.request(`/api/pricing?table=${crypto.randomUUID()}`)).status, 404);
    assert.equal((await editor.request("/api/pricing?history=xyz")).status, 400);
    const enorme = { action: "saveCosts", revision: 2, doc: { itens: [], texto: "x".repeat(700000) } };
    assert.equal((await editor.request("/api/pricing", enorme)).status, 413);
  });

  test("auditoria do módulo", () => {
    const acoes = db.psql("SELECT string_agg(DISTINCT action, ',' ORDER BY action) FROM adm_private.audit WHERE action LIKE 'pricing.%';");
    assert.equal(acoes, "pricing.costs_save,pricing.table_create,pricing.table_save");
  });
});
